import type { FilterId, Lang, SymbolDb, SymbolEntry } from '../types.ts'
import { stripVs } from './db.ts'
import { fold } from './fold.ts'
import { stripTone } from './skin-tone.ts'

export interface SearchOptions {
  langs: Lang[]
  filter?: FilterId | null
  /** The query started with `:`: shortcode prefixes rank like name prefixes. */
  shortcode?: boolean
  recents?: string[]
  favourites?: string[]
}

export interface Match {
  entry: SymbolEntry
  /**
   * 0 exact name, keyword or shortcode · 1 name prefix · 2 word or keyword prefix ·
   * 3 substring, or every word of the query matches · 4 one typo.
   */
  tier: number
}

interface Prepared {
  entry: SymbolEntry
  names: Partial<Record<Lang, string[]>>
  keywords: Partial<Record<Lang, string[]>>
  codes: string[]
  /** Distinct words long enough for typo matching. */
  words: Partial<Record<Lang, string[]>>
}

export interface SearchIndex {
  db: SymbolDb
  prepared: Prepared[]
  popularRank: Map<string, number>
}

const NONE = 99
const TYPO_MIN = 5

const keyOf = (char: string) => stripVs(stripTone(char))

export function createIndex(db: SymbolDb): SearchIndex {
  const prepared = db.entries.map((entry): Prepared => {
    const names: Prepared['names'] = {}
    const keywords: Prepared['keywords'] = {}
    const words: Prepared['words'] = {}
    for (const lang of ['en', 'tr', 'ja'] as const) {
      const n = entry.names[lang]
      names[lang] = [n?.name ?? '', lang === 'en' ? entry.uname : ''].map(fold).filter(Boolean)
      keywords[lang] = (n?.keywords ?? []).map(fold).filter(Boolean)
      const all = [...names[lang], ...keywords[lang]].flatMap((t) => t.split(' '))
      words[lang] = [...new Set(all.filter((w) => w.length >= TYPO_MIN - 1))]
    }
    return { entry, names, keywords, codes: entry.codes.map(fold), words }
  })
  return {
    db,
    prepared,
    popularRank: new Map(db.popular.map((c, i) => [keyOf(c), i])),
  }
}

/** True when `a` and `b` differ by at most one insertion, deletion or substitution. */
export function withinOneEdit(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false
  let i = 0
  let j = 0
  let edits = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++
      j++
      continue
    }
    if (++edits > 1) return false
    if (a.length > b.length) i++
    else if (a.length < b.length) j++
    else {
      i++
      j++
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1
}

const startsWord = (text: string, q: string) => text.startsWith(q) || text.includes(` ${q}`)

function inFilter(entry: SymbolEntry, filter: FilterId | null | undefined): boolean {
  if (!filter) return true
  return filter === 'emoji' ? entry.emoji : entry.cats.includes(filter)
}

function tierOf(p: Prepared, q: string, words: string[], opts: SearchOptions): number {
  const substring = q.length >= 2 || /\P{ASCII}/u.test(q)
  let best = NONE
  for (const c of p.codes) {
    if (c === q) return 0
    if (c.startsWith(q)) best = Math.min(best, opts.shortcode ? 1 : 2)
  }
  for (const lang of opts.langs) {
    for (const n of p.names[lang] ?? []) {
      if (n === q) return 0
      if (n.startsWith(q)) best = Math.min(best, 1)
      else if (n.includes(` ${q}`)) best = Math.min(best, 2)
      else if (substring && n.includes(q)) best = Math.min(best, 3)
    }
    for (const k of p.keywords[lang] ?? []) {
      if (k === q) return 0
      if (startsWord(k, q)) best = Math.min(best, 2)
      else if (substring && k.includes(q)) best = Math.min(best, 3)
    }
  }
  if (best === NONE && words.length > 1 && words.every((w) => matchesWord(p, w, opts.langs)))
    return 3
  if (best === NONE && words.length === 1 && q.length >= TYPO_MIN && hasTypoMatch(p, q, opts.langs))
    return 4
  return best
}

function matchesWord(p: Prepared, w: string, langs: Lang[]): boolean {
  if (p.codes.some((c) => c.startsWith(w))) return true
  return langs.some(
    (lang) =>
      (p.names[lang] ?? []).some((n) => startsWord(n, w)) ||
      (p.keywords[lang] ?? []).some((k) => startsWord(k, w))
  )
}

function hasTypoMatch(p: Prepared, q: string, langs: Lang[]): boolean {
  return langs.some((lang) => (p.words[lang] ?? []).some((w) => withinOneEdit(w, q)))
}

/** Ranked matches for a folded-or-raw word query (filters and shortcodes already parsed). */
export function search(index: SearchIndex, text: string, opts: SearchOptions): Match[] {
  const q = fold(text)
  if (!q) return []
  const words = q.split(' ')
  const favRank = new Map((opts.favourites ?? []).map((c, i) => [keyOf(c), i]))
  const recentRank = new Map((opts.recents ?? []).map((c, i) => [keyOf(c), i]))
  const ranked: Array<Match & { fav: number; recent: number; ascii: number; pop: number }> = []
  for (const p of index.prepared) {
    if (!inFilter(p.entry, opts.filter)) continue
    const tier = tierOf(p, q, words, opts)
    if (tier === NONE) continue
    const key = keyOf(p.entry.char)
    ranked.push({
      entry: p.entry,
      tier,
      fav: favRank.get(key) ?? Infinity,
      recent: recentRank.get(key) ?? Infinity,
      // Already on the keyboard: `-` after the dashes for "tire".
      ascii: /^[\x21-\x7e]$/.test(p.entry.char) ? 1 : 0,
      pop: index.popularRank.get(key) ?? Infinity,
    })
  }
  ranked.sort(
    (a, b) =>
      a.tier - b.tier ||
      a.fav - b.fav ||
      a.recent - b.recent ||
      a.ascii - b.ascii ||
      a.pop - b.pop ||
      a.entry.order - b.entry.order
  )
  return ranked.map(({ entry, tier }) => ({ entry, tier }))
}

/** Every entry of a filter, in data order. */
export function browse(index: SearchIndex, filter: FilterId): SymbolEntry[] {
  return index.db.entries.filter((e) => inFilter(e, filter))
}
