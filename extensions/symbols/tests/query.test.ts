// cspell:words Ꭺdmin
import { describe, it, expect } from 'vitest'
import { isCharacterQuery, parseQuery } from '../utils/query.ts'

const entity = (name: string) => ({ check: '✓', rarr: '→', amp: '&' })[name]
const parse = (q: string) => parseQuery(q, entity)

describe('parseQuery', () => {
  it('empty and whitespace-only queries browse', () => {
    expect(parse('')).toEqual({ kind: 'empty', filter: null })
    expect(parse('   ')).toEqual({ kind: 'empty', filter: null })
  })

  it('words are searched', () => {
    expect(parse('heart')).toEqual({ kind: 'words', text: 'heart', filter: null, shortcode: false })
    expect(parse(' ok işareti ')).toEqual({
      kind: 'words',
      text: 'ok işareti',
      filter: null,
      shortcode: false,
    })
    expect(parse('矢印').kind).toBe('words')
    expect(parse('ハート').kind).toBe('words')
    expect(parse('+1').kind).toBe('words')
  })

  it('category filters, alone, with words, and by unique prefix', () => {
    expect(parse('@arrows')).toEqual({ kind: 'empty', filter: 'arrows' })
    expect(parse('@arrows double')).toEqual({
      kind: 'words',
      text: 'double',
      filter: 'arrows',
      shortcode: false,
    })
    expect(parse('double @ARROWS')).toMatchObject({ text: 'double', filter: 'arrows' })
    expect(parse('@emoji cat')).toMatchObject({ text: 'cat', filter: 'emoji' })
    expect(parse('@cur')).toEqual({ kind: 'empty', filter: 'currency' })
    expect(parse('@nope')).toEqual({ kind: 'badFilter', name: 'nope' })
    expect(parse('@')).toEqual({ kind: 'empty', filter: null })
  })

  it('shortcodes with leading and optional trailing colon', () => {
    expect(parse(':tada:')).toEqual({ kind: 'words', text: 'tada', filter: null, shortcode: true })
    expect(parse(':smile')).toEqual({ kind: 'words', text: 'smile', filter: null, shortcode: true })
    expect(parse(':+1:')).toMatchObject({ text: '+1', shortcode: true })
    expect(parse(':')).toEqual({ kind: 'empty', filter: null })
  })

  it('code point forms resolve to characters', () => {
    for (const q of [
      'U+2713',
      'u+2713',
      'u2713',
      '0x2713',
      '&#x2713;',
      '&#10003;',
      '&check;',
      '\\u2713',
    ])
      expect([q, parse(q)]).toEqual([q, { kind: 'chars', text: '✓', via: 'codepoint' }])
    expect(parse('\\u{1F44D}')).toEqual({ kind: 'chars', text: '👍', via: 'codepoint' })
    expect(parse('U+1F468 U+200D U+1F469')).toEqual({
      kind: 'chars',
      text: '👨\u200d👩',
      via: 'codepoint',
    })
    expect(parse('&unknownentity;').kind).not.toBe('chars')
    expect(parse('U+110000').kind).not.toBe('chars')
  })

  it('characters switch to identify mode', () => {
    for (const q of ['✓', '–', '👍', 'Ꭺdmin', 'Ⅼ', '\u200c', 'a\u00a0b', '→→', '-', '¿', '²'])
      expect([q, parse(q).kind]).toEqual([q, 'chars'])
    expect(parse('\u00a0')).toEqual({ kind: 'chars', text: '\u00a0', via: 'typed' })
  })
})

describe('isCharacterQuery', () => {
  it('ordinary words in English, Turkish and Japanese are not', () => {
    for (const q of [
      'heart',
      'ok işareti',
      'İŞARET',
      'kalp',
      '矢印',
      'ハート',
      'にっこり',
      'abc 123',
    ])
      expect([q, isCharacterQuery(q)]).toEqual([q, false])
  })

  it('symbols, emoji, invisible characters and look-alike letters are', () => {
    // cspell:disable-next-line — Cyrillic look-alike of "paypal"
    for (const q of ['✓', '👍', '🇹🇷', '\u200b', '\ufeff', 'Ꭺdmin', 'раураl', '𝐀', 'Ⅻ', '—'])
      expect([q, isCharacterQuery(q)]).toEqual([q, true])
  })
})
