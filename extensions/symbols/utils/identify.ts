// cspell:words EMSP ENSP HWHF IDSP LSEP MMSP MQSP NNBSP NQSP PSEP
import type { CodepointInfo, GraphemeKind, IdentifyGrapheme } from '../types.ts'
import { escapeForms } from './escape.ts'
import type { UnicodeTables } from './unicode.ts'

/** At most this many graphemes of a paste are listed. */
export const MAX_GRAPHEMES = 64

const CATEGORIES = [
  'Lu',
  'Ll',
  'Lt',
  'Lm',
  'Lo',
  'Mn',
  'Mc',
  'Me',
  'Nd',
  'Nl',
  'No',
  'Pc',
  'Pd',
  'Ps',
  'Pe',
  'Pi',
  'Pf',
  'Po',
  'Sm',
  'Sc',
  'Sk',
  'So',
  'Zs',
  'Zl',
  'Zp',
  'Cc',
  'Cf',
  'Cs',
  'Co',
].map((gc) => [gc, new RegExp(`\\p{gc=${gc}}`, 'u')] as const)

const LABELS: Record<number, string> = {
  0x09: 'TAB',
  0x0a: 'LF',
  0x0d: 'CR',
  0xa0: 'NBSP',
  0xad: 'SHY',
  0x034f: 'CGJ',
  0x061c: 'ALM',
  0x115f: 'HCF',
  0x1160: 'HJF',
  0x180e: 'MVS',
  0x2000: 'NQSP',
  0x2001: 'MQSP',
  0x2002: 'ENSP',
  0x2003: 'EMSP',
  0x2004: '3/MSP',
  0x2005: '4/MSP',
  0x2006: '6/MSP',
  0x2007: 'FSP',
  0x2008: 'PSP',
  0x2009: 'THSP',
  0x200a: 'HSP',
  0x200b: 'ZWSP',
  0x200c: 'ZWNJ',
  0x200d: 'ZWJ',
  0x200e: 'LRM',
  0x200f: 'RLM',
  0x2028: 'LSEP',
  0x2029: 'PSEP',
  0x202a: 'LRE',
  0x202b: 'RLE',
  0x202c: 'PDF',
  0x202d: 'LRO',
  0x202e: 'RLO',
  0x202f: 'NNBSP',
  0x205f: 'MMSP',
  0x2060: 'WJ',
  0x2061: 'f()',
  0x2062: '×',
  0x2063: ',',
  0x2064: '+',
  0x2066: 'LRI',
  0x2067: 'RLI',
  0x2068: 'FSI',
  0x2069: 'PDI',
  0x3000: 'IDSP',
  0x3164: 'HF',
  0xfeff: 'BOM',
  0xffa0: 'HWHF',
}

export function generalCategory(cp: number): string {
  const ch = String.fromCodePoint(cp)
  return CATEGORIES.find(([, re]) => re.test(ch))?.[0] ?? 'Cn'
}

/** Renders as nothing (or blank space other than U+0020). */
export function isInvisible(cp: number): boolean {
  if (cp === 0x20) return false
  const ch = String.fromCodePoint(cp)
  return /\p{Default_Ignorable_Code_Point}|[\p{Cc}\p{Z}]/u.test(ch) || cp === 0x2800
}

/** Short label shown in place of an invisible character. */
export function invisibleLabel(cp: number): string | null {
  if (LABELS[cp]) return LABELS[cp]
  if (cp >= 0xfe00 && cp <= 0xfe0f) return `VS${cp - 0xfe00 + 1}`
  if (cp >= 0xe0100 && cp <= 0xe01ef) return `VS${cp - 0xe0100 + 17}`
  if (cp >= 0xe0020 && cp <= 0xe007f) return 'TAG'
  return isInvisible(cp) ? `U+${cp.toString(16).toUpperCase().padStart(4, '0')}` : null
}

const hexOf = (cp: number) => `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`

function codepointInfo(cp: number, tables: UnicodeTables): CodepointInfo {
  const block = tables.block(cp) ?? 'No block'
  const invisible = isInvisible(cp)
  const look = tables.looksLike(cp)
  const lookCp = look?.codePointAt(0)
  return {
    cp,
    hex: hexOf(cp),
    char: String.fromCodePoint(cp),
    name: tables.name(cp) ?? `${block} ${hexOf(cp)}`,
    category: generalCategory(cp),
    block,
    script: tables.script(cp),
    invisible,
    label: invisible ? invisibleLabel(cp) : null,
    looksLike:
      look && lookCp !== undefined
        ? { char: look, hex: hexOf(lookCp), name: tables.name(lookCp) ?? '' }
        : null,
  }
}

function kindOf(cps: number[]): GraphemeKind {
  if (cps.length === 1) return 'char'
  if (cps.includes(0x200d)) return 'zwj'
  if (cps.length === 2 && cps.every((cp) => cp >= 0x1f1e6 && cp <= 0x1f1ff)) return 'flag'
  if (cps.some((cp) => cp >= 0xe0020 && cp <= 0xe007f)) return 'tag'
  if (cps.at(-1) === 0x20e3) return 'keycap'
  if (cps.some((cp) => cp >= 0x1f3fb && cp <= 0x1f3ff)) return 'modifier'
  if (cps.some((cp) => cp === 0xfe0e || cp === 0xfe0f)) return 'variation'
  return 'sequence'
}

/**
 * Splits text into grapheme clusters and describes every code point: name, category,
 * block, script, visibility, ASCII look-alike, and the escape forms of each grapheme.
 */
export function identify(
  text: string,
  tables: UnicodeTables,
  label?: (grapheme: string) => string | null
): IdentifyGrapheme[] {
  const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' })
  const out: IdentifyGrapheme[] = []
  for (const { segment } of segmenter.segment(text)) {
    if (out.length >= MAX_GRAPHEMES) break
    const cps = [...segment].map((c) => c.codePointAt(0)!)
    const codepoints = cps.map((cp) => codepointInfo(cp, tables))
    out.push({
      text: segment,
      kind: kindOf(cps),
      name: label?.(segment) ?? null,
      codepoints,
      invisible: codepoints.every((c) => c.invisible),
      confusable: codepoints.some((c) => c.looksLike !== null),
      forms: escapeForms(segment, {
        name: (cp) => tables.name(cp),
        entity: (t) => tables.entityFor(t),
      }),
    })
  }
  return out
}
