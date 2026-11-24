import type { CategoryId, Lang, RawBase, RawNames, SymbolDb, SymbolEntry } from '../types.ts'

const LANGS: Lang[] = ['en', 'tr', 'ja']

export const stripVs = (s: string): string => s.replace(/\uFE0F/g, '')

/** Builds the in-memory database from the generated base and per-language names. */
export function createDb(
  base: RawBase,
  names: Partial<Record<Lang, RawNames>>,
  version: string
): SymbolDb {
  const entries: SymbolEntry[] = base.e.map(([char, cats, flags, uname, codes], order) => {
    const entry: SymbolEntry = {
      char,
      cats: cats.map((i) => base.cats[i] as CategoryId),
      emoji: (flags & 1) !== 0,
      tone: (flags & 2) !== 0,
      uname,
      codes: codes ? codes.split(' ') : [],
      order,
      names: {},
    }
    for (const lang of LANGS) {
      const row = names[lang]?.[char]
      if (row) entry.names[lang] = { name: row[0] ?? '', keywords: row.slice(1) }
    }
    return entry
  })
  const byChar = new Map<string, SymbolEntry>()
  for (const e of entries) {
    byChar.set(e.char, e)
    if (!byChar.has(stripVs(e.char))) byChar.set(stripVs(e.char), e)
  }
  return {
    version,
    entries,
    byChar,
    popular: base.popular,
    modifierBases: new Set(base.bases),
  }
}

/** Display name: the UI language, then English, then the lowercased Unicode name. */
export function entryName(entry: SymbolEntry, lang: Lang): string {
  return entry.names[lang]?.name || entry.names.en?.name || entry.uname.toLowerCase()
}
