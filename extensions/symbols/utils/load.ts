import base, { VERSION } from '../data/base.ts'
import namesEn from '../data/names-en.ts'
import namesTr from '../data/names-tr.ts'
import namesJa from '../data/names-ja.ts'
import * as unicodeData from '../data/unicode.ts'
import type { RawBase, RawNames, SymbolDb } from '../types.ts'
import { createDb } from './db.ts'
import { createUnicodeTables, type UnicodeTables } from './unicode.ts'

// Backend only: the data modules are strings, parsed here on first use.

let db: SymbolDb | null = null
let unicode: UnicodeTables | null = null

export function loadDb(): SymbolDb {
  db ??= createDb(
    JSON.parse(base) as RawBase,
    {
      en: JSON.parse(namesEn) as RawNames,
      tr: JSON.parse(namesTr) as RawNames,
      ja: JSON.parse(namesJa) as RawNames,
    },
    VERSION
  )
  return db
}

export function loadUnicode(): UnicodeTables {
  unicode ??= createUnicodeTables(unicodeData)
  return unicode
}
