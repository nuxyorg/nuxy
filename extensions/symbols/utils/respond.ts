import type {
  BrowseSectionId,
  CategoryInfo,
  IdentifyGrapheme,
  ItemSection,
  Lang,
  SearchResponse,
  SkinTone,
  SymbolDb,
  SymbolEntry,
  SymbolItem,
  SymbolSettings,
} from '../types.ts'
import { CATEGORY_IDS, EMOJI_CATEGORY_IDS, SECTION_ICONS } from './categories.ts'
import { entryName, stripVs } from './db.ts'
import { identify, invisibleLabel } from './identify.ts'
import { parseQuery } from './query.ts'
import { browse, search, type SearchIndex } from './search.ts'
import { applyTone, stripTone } from './skin-tone.ts'
import type { UnicodeTables } from './unicode.ts'

/** Search results stay capped so a vague query does not dump thousands of rows. */
export const RESULT_LIMIT = 400
/** Category browse lists every character in that group (largest group is under this). */
export const BROWSE_LIMIT = 2500

const LANGS: Lang[] = ['en', 'tr', 'ja']

export interface QueryContext {
  db: SymbolDb
  index: SearchIndex
  /** Loaded only for identify mode, entities and characters outside the data. */
  unicode: () => UnicodeTables
  uiLang: Lang
  langs: Lang[]
  tone: SkinTone
  recents: string[]
  favourites: string[]
  limit?: number
}

/** `tr-TR` → `tr`; anything without data → `en`. */
export function uiLanguage(locale: string | undefined): Lang {
  const base = (locale ?? 'en').toLowerCase().split(/[-_]/)[0] as Lang
  return LANGS.includes(base) ? base : 'en'
}

/** Languages searched: the UI language and English, or all three (UI language first). */
export function searchLanguages(setting: SymbolSettings['searchLanguages'], ui: Lang): Lang[] {
  return setting === 'all'
    ? [ui, ...LANGS.filter((l) => l !== ui)]
    : [...new Set([ui, 'en' as Lang])]
}

const keyOf = (char: string) => stripVs(stripTone(char))

function lookup(db: SymbolDb, char: string): SymbolEntry | undefined {
  return (
    db.byChar.get(char) ??
    db.byChar.get(stripVs(char)) ??
    db.byChar.get(stripTone(char)) ??
    db.byChar.get(keyOf(char))
  )
}

function singleCodepoint(char: string): number | null {
  const cps = [...char]
  return cps.length === 1 ? cps[0].codePointAt(0)! : null
}

/** One grid item; characters outside the data (chosen in identify mode) are named from Unicode. */
export function itemFor(char: string, section: ItemSection, ctx: QueryContext): SymbolItem {
  const entry = lookup(ctx.db, char)
  const cp = singleCodepoint(char)
  const fav = new Set(ctx.favourites.map(keyOf))
  const shown =
    section === 'result' && entry?.tone
      ? applyTone(entry.char, ctx.tone, ctx.db.modifierBases)
      : char
  let name = entry ? entryName(entry, ctx.uiLang) : ''
  let uname = entry?.uname ?? ''
  if (!entry && cp !== null) {
    uname = ctx.unicode().name(cp) ?? ''
    name = uname.toLowerCase()
  }
  return {
    char: shown,
    base: entry?.char ?? char,
    name,
    uname,
    codes: entry?.codes ?? [],
    emoji: entry?.emoji ?? false,
    tone: entry?.tone ?? false,
    favourite: fav.has(keyOf(char)),
    section,
    label: cp !== null ? invisibleLabel(cp) : null,
    entity: ctx.unicode().entityFor(stripTone(shown)) ?? null,
  }
}

function browseHome(ctx: QueryContext): SymbolItem[] {
  const seen = new Set<string>()
  const items: SymbolItem[] = []
  const push = (char: string, section: ItemSection) => {
    const key = keyOf(char)
    if (seen.has(key)) return
    seen.add(key)
    items.push(itemFor(char, section, ctx))
  }
  ctx.favourites.forEach((c) => push(c, 'favourite'))
  ctx.recents.forEach((c) => push(c, 'recent'))
  for (const c of ctx.db.popular) {
    const entry = lookup(ctx.db, c)
    push(entry?.tone ? applyTone(entry.char, ctx.tone, ctx.db.modifierBases) : c, 'popular')
  }
  return items
}

/** Sidebar rows: favourites/recents when non-empty, then emoji groups, then symbol groups. */
export function categoryCatalog(ctx: QueryContext): CategoryInfo[] {
  const counts = new Map<string, number>()
  let emojiCount = 0
  for (const e of ctx.db.entries) {
    if (e.emoji) emojiCount++
    for (const c of e.cats) counts.set(c, (counts.get(c) ?? 0) + 1)
  }
  const row = (id: BrowseSectionId, count: number): CategoryInfo => ({
    id,
    count,
    icon: SECTION_ICONS[id],
  })
  const out: CategoryInfo[] = []
  if (ctx.favourites.length) out.push(row('favourites', ctx.favourites.length))
  if (ctx.recents.length) out.push(row('recents', ctx.recents.length))
  out.push(row('emoji', emojiCount))
  for (const id of EMOJI_CATEGORY_IDS) out.push(row(id, counts.get(id) ?? 0))
  for (const id of CATEGORY_IDS) {
    if ((EMOJI_CATEGORY_IDS as readonly string[]).includes(id)) continue
    out.push(row(id, counts.get(id) ?? 0))
  }
  return out.filter((c) => c.count > 0)
}

function browseSection(section: BrowseSectionId, ctx: QueryContext): SymbolItem[] {
  if (section === 'favourites') {
    return ctx.favourites.map((c) => itemFor(c, 'favourite', ctx))
  }
  if (section === 'recents') {
    return ctx.recents.map((c) => itemFor(c, 'recent', ctx))
  }
  const browseLimit = ctx.limit ?? BROWSE_LIMIT
  const all = browse(ctx.index, section)
  return all.slice(0, browseLimit).map((e) => itemFor(e.char, 'result', ctx))
}

/** The tool's answer to an omnibar query: browse, search, or identify. */
export function runQuery(raw: string, ctx: QueryContext): SearchResponse {
  const searchLimit = ctx.limit ?? RESULT_LIMIT
  const browseLimit = ctx.limit ?? BROWSE_LIMIT
  const parsed = parseQuery(raw, (name) => ctx.unicode().resolveEntity(name))
  const categories = categoryCatalog(ctx)
  const empty = { identify: [] as IdentifyGrapheme[], truncated: false, categories }
  if (parsed.kind === 'badFilter') {
    return {
      mode: 'badFilter',
      filter: null,
      items: [],
      identify: [],
      truncated: false,
      categories,
    }
  }
  if (parsed.kind === 'chars') {
    const graphemes = identify(parsed.text, ctx.unicode(), (g) => {
      const entry = lookup(ctx.db, g)
      return entry ? entryName(entry, ctx.uiLang) : null
    }).slice(0, searchLimit)
    return {
      mode: 'identify',
      filter: null,
      items: graphemes.map((g) => itemFor(g.text, 'identify', ctx)),
      identify: graphemes,
      truncated: false,
      categories: [],
    }
  }
  if (parsed.kind === 'empty') {
    if (!parsed.filter) {
      return { mode: 'browse', filter: null, items: browseHome(ctx), ...empty }
    }
    const all = browse(ctx.index, parsed.filter)
    return {
      mode: 'browse',
      filter: parsed.filter,
      items: all.slice(0, browseLimit).map((e) => itemFor(e.char, 'result', ctx)),
      identify: [],
      truncated: all.length > browseLimit,
      categories,
    }
  }
  const matches = search(ctx.index, parsed.text, {
    langs: ctx.langs,
    filter: parsed.filter,
    shortcode: parsed.shortcode,
    recents: ctx.recents,
    favourites: ctx.favourites,
  })
  return {
    mode: 'search',
    filter: parsed.filter,
    items: matches.slice(0, searchLimit).map((m) => itemFor(m.entry.char, 'result', ctx)),
    identify: [],
    truncated: matches.length > searchLimit,
    categories,
  }
}

/** Browse one sidebar section (used when the omnibar is empty). */
export function runBrowse(section: BrowseSectionId, ctx: QueryContext): SearchResponse {
  const categories = categoryCatalog(ctx)
  const browseLimit = ctx.limit ?? BROWSE_LIMIT
  if (section === 'favourites' || section === 'recents') {
    return {
      mode: 'browse',
      filter: null,
      items: browseSection(section, ctx),
      identify: [],
      truncated: false,
      categories,
    }
  }
  const all = browse(ctx.index, section)
  return {
    mode: 'browse',
    filter: section,
    items: all.slice(0, browseLimit).map((e) => itemFor(e.char, 'result', ctx)),
    identify: [],
    truncated: all.length > browseLimit,
    categories,
  }
}
