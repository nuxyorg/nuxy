import type { EscapeForm, FormId } from '../types.ts'

export interface EscapeOptions {
  /** Unicode name of a code point, for Python `\N{…}`. */
  name?: (cp: number) => string | null
  /** HTML entity name for the whole text. */
  entity?: (text: string) => string | null
}

const hex = (n: number, width = 4) => n.toString(16).toUpperCase().padStart(width, '0')
const codepoints = (text: string) => [...text].map((c) => c.codePointAt(0)!)

function utf16Units(cp: number): number[] {
  if (cp <= 0xffff) return [cp]
  const v = cp - 0x10000
  return [0xd800 + (v >> 10), 0xdc00 + (v & 0x3ff)]
}

/** `U+2713`, space-separated for sequences. */
export function codepointLabel(text: string): string {
  return codepoints(text)
    .map((cp) => `U+${hex(cp)}`)
    .join(' ')
}

/** Every copyable form of the text. The numeric HTML form is listed only next to a named one. */
export function escapeForms(text: string, opts: EscapeOptions = {}): EscapeForm[] {
  const cps = codepoints(text)
  const htmlHex = cps.map((cp) => `&#x${hex(cp, 1)};`).join('')
  const entity = opts.entity?.(text)
  const forms: Array<[FormId, string]> = [
    ['char', text],
    ['codepoint', codepointLabel(text)],
    ['html', entity ? `&${entity};` : htmlHex],
    ['htmlHex', htmlHex],
    ['css', cps.map((cp) => `\\${hex(cp, 1)}`).join('')],
    ['js', cps.map((cp) => (cp > 0xffff ? `\\u{${hex(cp)}}` : `\\u${hex(cp)}`)).join('')],
    [
      'json',
      cps
        .flatMap(utf16Units)
        .map((u) => `\\u${hex(u)}`)
        .join(''),
    ],
    [
      'python',
      cps
        .map((cp) => {
          const name = opts.name?.(cp)
          if (name) return `\\N{${name}}`
          return cp > 0xffff ? `\\U${hex(cp, 8)}` : `\\u${hex(cp)}`
        })
        .join(''),
    ],
    [
      'utf8',
      [...new TextEncoder().encode(text)]
        .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
        .join(' '),
    ],
    [
      'utf16',
      cps
        .flatMap(utf16Units)
        .map((u) => hex(u))
        .join(' '),
    ],
  ]
  return forms.filter(([id]) => id !== 'htmlHex' || entity).map(([id, value]) => ({ id, value }))
}
