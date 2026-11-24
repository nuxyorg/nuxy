import { flattenTranslations, interpolate, selectPlural } from '@nuxyorg/core'
import en from '../locales/en.json'
import type { CategoryId, Lang, RawBase, RawNames, Translate } from '../types.ts'
import { createDb } from '../utils/db.ts'
import { CATEGORY_IDS } from '../utils/categories.ts'

const flat = flattenTranslations(en)

/** The English translator, as the kernel would build it. */
export const t: Translate = (key, vars, count) => {
  const template =
    (count === undefined ? undefined : selectPlural(flat, key, count, 'en')) ?? flat[key] ?? key
  return vars ? interpolate(template, vars) : template
}

export interface FixtureRow {
  char: string
  cats?: CategoryId[]
  emoji?: boolean
  tone?: boolean
  uname?: string
  codes?: string
  en?: string[]
  tr?: string[]
  ja?: string[]
}

/** A small database in the generated format, for ranking tests independent of the real data. */
export function makeDb(rows: FixtureRow[], popular: string[] = []) {
  const base: RawBase = {
    cats: [...CATEGORY_IDS],
    bases: [0x1f44d],
    popular,
    e: rows.map((r) => [
      r.char,
      (r.cats ?? ['symbols']).map((c) => CATEGORY_IDS.indexOf(c)),
      (r.emoji ? 1 : 0) | (r.tone ? 2 : 0),
      r.uname ?? '',
      r.codes ?? '',
    ]),
  }
  const names = {} as Record<Lang, RawNames>
  for (const lang of ['en', 'tr', 'ja'] as const) {
    names[lang] = {}
    for (const r of rows) if (r[lang]) names[lang][r.char] = r[lang]!
  }
  return createDb(base, names, 'fixture')
}
