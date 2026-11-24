import type { FilterId } from '../types.ts'
import { FILTER_IDS } from './categories.ts'
import { fold } from './fold.ts'

export type ParsedQuery =
  | { kind: 'empty'; filter: FilterId | null }
  | { kind: 'words'; text: string; filter: FilterId | null; shortcode: boolean }
  /** Identify mode: typed or pasted characters, or code points (`U+2713`, `&check;`). */
  | { kind: 'chars'; text: string; via: 'typed' | 'codepoint' }
  | { kind: 'badFilter'; name: string }

type EntityResolver = (name: string) => string | undefined

const CODEPOINT =
  /^(?:u\+([0-9a-f]{1,6})|u([0-9a-f]{4,6})|0x([0-9a-f]{1,6})|\\u\{([0-9a-f]{1,6})\}|\\u([0-9a-f]{4})|&#x([0-9a-f]{1,6});?)$/i
const DECIMAL = /^&#(\d{1,7});?$/
const ENTITY = /^&([a-z][a-z0-9]{1,31});$/i

/** Characters that are never typed as part of a word: always identify the raw text. */
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]|(?! )\p{Zs}/u

/** `U+2713`, `u2713`, `0x2713`, `\u2713`, `\u{1F44D}`, `&#x2713;`, `&#10003;`, `&check;`, space-separated. */
export function parseCodepoints(text: string, entity?: EntityResolver): string | null {
  let out = ''
  for (const token of text.split(/\s+/)) {
    const m = CODEPOINT.exec(token)
    const d = DECIMAL.exec(token)
    let cp: number | null = null
    if (m) {
      if (m[2] && !/\d/.test(m[2])) return null
      cp = parseInt(m.slice(1).find(Boolean)!, 16)
    } else if (d) {
      cp = parseInt(d[1], 10)
    } else {
      const e = ENTITY.exec(token)
      const resolved = e ? entity?.(e[1]) : undefined
      if (!resolved) return null
      out += resolved
      continue
    }
    if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return null
    out += String.fromCodePoint(cp)
  }
  return out || null
}

function isWordLetter(ch: string, cp: number): boolean {
  if (/\p{scx=Hiragana}|\p{scx=Katakana}|\p{scx=Han}/u.test(ch)) return true
  if (cp >= 0xff21 && cp <= 0xff5a) return true
  return /\p{Script=Latin}/u.test(ch) && (cp < 0x250 || (cp >= 0x1e00 && cp <= 0x1eff))
}

/**
 * True when the text is characters to identify rather than words to search: symbols,
 * emoji, invisible characters, non-ASCII punctuation, letters outside Latin and Japanese
 * (characters that look Latin, such as Cherokee Ꭺ or Cyrillic а), or ASCII punctuation alone.
 */
export function isCharacterQuery(text: string): boolean {
  let hasWordChar = false
  for (const ch of text) {
    const cp = ch.codePointAt(0)!
    if (cp < 0x80) {
      if (/[a-z0-9]/i.test(ch)) hasWordChar = true
      continue
    }
    if (INVISIBLE.test(ch)) return true
    if (/\p{L}/u.test(ch)) {
      if (!isWordLetter(ch, cp)) return true
      hasWordChar = true
      continue
    }
    if (cp >= 0xff10 && cp <= 0xff19) {
      hasWordChar = true
      continue
    }
    return true
  }
  return !hasWordChar && text.trim().length > 0
}

function resolveFilter(name: string): FilterId | null {
  const exact = FILTER_IDS.find((f) => f === name)
  if (exact) return exact
  const prefixed = FILTER_IDS.filter((f) => f.startsWith(name))
  return prefixed.length === 1 ? prefixed[0] : null
}

export function parseQuery(raw: string, entity?: EntityResolver): ParsedQuery {
  if (INVISIBLE.test(raw)) return { kind: 'chars', text: raw, via: 'typed' }
  const text = raw.trim()
  if (!text) return { kind: 'empty', filter: null }
  const codepoints = parseCodepoints(text, entity)
  if (codepoints) return { kind: 'chars', text: codepoints, via: 'codepoint' }

  let filter: FilterId | null = null
  const rest: string[] = []
  for (const token of text.split(/\s+/)) {
    if (!token.startsWith('@') || token.length === 1) {
      if (token !== '@') rest.push(token)
      continue
    }
    const name = token.slice(1)
    const found = resolveFilter(fold(name))
    if (!found) return { kind: 'badFilter', name }
    filter = found
  }

  let words = rest.join(' ')
  let shortcode = false
  if (words.startsWith(':')) {
    shortcode = true
    words = words.replace(/^:+|:+$/g, '')
  }
  if (!words) return { kind: 'empty', filter }
  if (isCharacterQuery(words)) return { kind: 'chars', text: words, via: 'typed' }
  return { kind: 'words', text: words, filter, shortcode }
}
