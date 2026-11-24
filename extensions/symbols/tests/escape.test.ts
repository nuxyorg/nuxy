import { describe, it, expect } from 'vitest'
import { codepointLabel, escapeForms } from '../utils/escape.ts'

const forms = (s: string, opts?: Parameters<typeof escapeForms>[1]) =>
  Object.fromEntries(escapeForms(s, opts).map((f) => [f.id, f.value]))

describe('escapeForms', () => {
  it('a BMP character', () => {
    expect(
      forms('✓', {
        name: (cp) => (cp === 0x2713 ? 'CHECK MARK' : null),
        entity: (t) => (t === '✓' ? 'check' : null),
      })
    ).toEqual({
      char: '✓',
      codepoint: 'U+2713',
      html: '&check;',
      htmlHex: '&#x2713;',
      css: '\\2713',
      js: '\\u2713',
      json: '\\u2713',
      python: '\\N{CHECK MARK}',
      utf8: 'E2 9C 93',
      utf16: '2713',
    })
  })

  it('an astral character: \\u{…} in JS, a surrogate pair in JSON, \\U in Python', () => {
    const f = forms('👍')
    expect(f.codepoint).toBe('U+1F44D')
    expect(f.js).toBe('\\u{1F44D}')
    expect(f.json).toBe('\\uD83D\\uDC4D')
    expect(f.python).toBe('\\U0001F44D')
    expect(f.utf8).toBe('F0 9F 91 8D')
    expect(f.utf16).toBe('D83D DC4D')
    expect(f.html).toBe('&#x1F44D;')
    expect(f.htmlHex).toBeUndefined()
    expect(f.css).toBe('\\1F44D')
  })

  it('sequences escape every code point', () => {
    const f = forms('👨\u200d👩')
    expect(f.codepoint).toBe('U+1F468 U+200D U+1F469')
    expect(f.js).toBe('\\u{1F468}\\u200D\\u{1F469}')
    expect(f.css).toBe('\\1F468\\200D\\1F469')
    expect(f.html).toBe('&#x1F468;&#x200D;&#x1F469;')
  })

  it('Python uses \\N{…} only where a name is known', () => {
    const f = forms('a\u00e9', {
      name: (cp) => (cp === 0xe9 ? 'LATIN SMALL LETTER E WITH ACUTE' : null),
    })
    expect(f.python).toBe('\\u0061\\N{LATIN SMALL LETTER E WITH ACUTE}')
  })

  it('codepointLabel', () => {
    expect(codepointLabel('A')).toBe('U+0041')
    expect(codepointLabel('🇹🇷')).toBe('U+1F1F9 U+1F1F7')
  })
})
