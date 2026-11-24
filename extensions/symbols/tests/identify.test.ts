// cspell:words Ꭺdmin
import { describe, it, expect } from 'vitest'
import { identify, generalCategory, invisibleLabel, isInvisible } from '../utils/identify.ts'
import { loadUnicode } from '../utils/load.ts'

const tables = loadUnicode()
const run = (s: string) => identify(s, tables)

describe('identify', () => {
  it('names a single character with code point, category, block and script', () => {
    const [g] = run('–')
    expect(g.kind).toBe('char')
    expect(g.codepoints).toEqual([
      expect.objectContaining({
        hex: 'U+2013',
        name: 'EN DASH',
        category: 'Pd',
        block: 'General Punctuation',
        script: 'Common',
        invisible: false,
      }),
    ])
    expect(g.codepoints[0].looksLike).toMatchObject({ char: '-', hex: 'U+002D' })
    expect(g.confusable).toBe(true)
  })

  it('example 4: the Cherokee letter in Ꭺdmin looks like Latin A', () => {
    const graphemes = run('Ꭺdmin')
    expect(graphemes.map((g) => g.text)).toEqual(['Ꭺ', 'd', 'm', 'i', 'n'])
    const a = graphemes[0].codepoints[0]
    expect(a).toMatchObject({ hex: 'U+13AA', name: 'CHEROKEE LETTER GO', script: 'Cherokee' })
    expect(a.looksLike).toMatchObject({ char: 'A', hex: 'U+0041', name: 'LATIN CAPITAL LETTER A' })
    expect(graphemes.slice(1).every((g) => !g.confusable)).toBe(true)
  })

  it('breaks a ZWJ family into its members', () => {
    const [g] = run('👨‍👩‍👧')
    expect(g.kind).toBe('zwj')
    expect(g.codepoints.map((c) => c.name)).toEqual([
      'MAN',
      'ZERO WIDTH JOINER',
      'WOMAN',
      'ZERO WIDTH JOINER',
      'GIRL',
    ])
    expect(g.codepoints[1]).toMatchObject({ invisible: true, label: 'ZWJ' })
  })

  it('flags are two regional indicators', () => {
    const [g] = run('🇹🇷')
    expect(g.kind).toBe('flag')
    expect(g.codepoints.map((c) => c.name)).toEqual([
      'REGIONAL INDICATOR SYMBOL LETTER T',
      'REGIONAL INDICATOR SYMBOL LETTER R',
    ])
  })

  it('keycaps, skin tones and variation selectors', () => {
    const [keycap] = run('1️⃣')
    expect(keycap.kind).toBe('keycap')
    expect(keycap.codepoints.map((c) => c.hex)).toEqual(['U+0031', 'U+FE0F', 'U+20E3'])
    expect(keycap.codepoints[1]).toMatchObject({ name: 'VARIATION SELECTOR-16', invisible: true })
    const [tone] = run('👍🏽')
    expect(tone.kind).toBe('modifier')
    expect(tone.codepoints[1].name).toBe('EMOJI MODIFIER FITZPATRICK TYPE-4')
    expect(run('❤️')[0].kind).toBe('variation')
  })

  it('invisible characters are named and marked', () => {
    const graphemes = run('a\u200bb\u00a0c\ufeff\u200c')
    const invisible = graphemes.filter((g) => g.invisible)
    expect(invisible.map((g) => g.codepoints[0].label)).toEqual(['ZWSP', 'NBSP', 'BOM', 'ZWNJ'])
    expect(invisible.map((g) => g.codepoints[0].name)).toEqual([
      'ZERO WIDTH SPACE',
      'NO-BREAK SPACE',
      'ZERO WIDTH NO-BREAK SPACE',
      'ZERO WIDTH NON-JOINER',
    ])
  })

  it('algorithmic names: CJK ideographs and Hangul syllables', () => {
    expect(run('漢')[0].codepoints[0].name).toBe('CJK UNIFIED IDEOGRAPH-6F22')
    expect(run('한')[0].codepoints[0].name).toBe('HANGUL SYLLABLE HAN')
  })

  it('control characters use their Unicode 1.0 name', () => {
    expect(run('\t')[0].codepoints[0]).toMatchObject({ name: 'CHARACTER TABULATION', label: 'TAB' })
  })

  it('each grapheme carries its escape forms', () => {
    const [g] = run('✓')
    expect(g.forms.find((f) => f.id === 'html')?.value).toBe('&check;')
    expect(g.forms.find((f) => f.id === 'python')?.value).toBe('\\N{CHECK MARK}')
  })

  it('a long paste is capped', () => {
    expect(run('x'.repeat(500)).length).toBeLessThanOrEqual(64)
  })
})

describe('character properties', () => {
  it('general category', () => {
    expect(generalCategory(0x41)).toBe('Lu')
    expect(generalCategory(0x2192)).toBe('Sm')
    expect(generalCategory(0x200b)).toBe('Cf')
    expect(generalCategory(0xe000)).toBe('Co')
  })

  it('invisibility and labels', () => {
    expect(isInvisible(0x20)).toBe(false)
    expect(isInvisible(0xa0)).toBe(true)
    expect(isInvisible(0xfe0f)).toBe(true)
    expect(isInvisible(0x3164)).toBe(true)
    expect(isInvisible(0x41)).toBe(false)
    expect(invisibleLabel(0x200d)).toBe('ZWJ')
    expect(invisibleLabel(0x2009)).toBe('THSP')
    expect(invisibleLabel(0x41)).toBeNull()
  })
})
