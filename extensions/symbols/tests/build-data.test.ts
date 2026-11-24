import { describe, it, expect } from 'vitest'
import {
  buildData,
  parseBlocks,
  parseConfusables,
  parseEmojiTest,
  parseScripts,
  parseUnicodeData,
  tsString,
} from '../scripts/build-data.mjs'

const EMOJI_TEST = `# Version: 18.0
# group: Smileys & Emotion
# subgroup: heart
2764 FE0F                                              ; fully-qualified     # ❤️ E0.6 red heart
2764                                                   ; unqualified         # ❤ E0.6 red heart
# group: People & Body
# subgroup: hand-fingers-closed
1F44D                                                  ; fully-qualified     # 👍 E0.6 thumbs up
1F44D 1F3FB                                            ; fully-qualified     # 👍🏻 E1.0 thumbs up: light skin tone
1F44D 1F3FC                                            ; fully-qualified     # 👍🏼 E1.0 thumbs up: medium-light skin tone
1F44D 1F3FD                                            ; fully-qualified     # 👍🏽 E1.0 thumbs up: medium skin tone
1F44D 1F3FE                                            ; fully-qualified     # 👍🏾 E1.0 thumbs up: medium-dark skin tone
1F44D 1F3FF                                            ; fully-qualified     # 👍🏿 E1.0 thumbs up: dark skin tone
# group: Component
1F3FB                                                  ; fully-qualified     # 🏻 E1.0 light skin tone
`

const UNICODE_DATA = `0009;<control>;Cc;0;S;;;;;N;CHARACTER TABULATION;;;;
2013;EN DASH;Pd;0;ON;;;;;N;;;;;
2190;LEFTWARDS ARROW;Sm;0;ON;;;;;N;LEFT ARROW;;;;
2191;UPWARDS ARROW;Sm;0;ON;;;;;N;UP ARROW;;;;
2713;CHECK MARK;So;0;ON;;;;;N;;;;;
2764;HEAVY BLACK HEART;So;0;ON;;;;;N;;;;;
4E00;<CJK Ideograph, First>;Lo;0;L;;;;;N;;;;;
9FFF;<CJK Ideograph, Last>;Lo;0;L;;;;;N;;;;;
F900;CJK COMPATIBILITY IDEOGRAPH-F900;Lo;0;L;8C48;;;;N;;;;;
F901;CJK COMPATIBILITY IDEOGRAPH-F901;Lo;0;L;66F4;;;;N;;;;;
1F44D;THUMBS UP SIGN;So;0;ON;;;;;N;;;;;
`

const source = () => ({
  curated: {
    categories: { arrows: ['2190-2192'], symbols: ['2713'] },
    keyboard: '↑',
    categoryKeywords: { arrows: { en: ['arrow'], tr: ['ok'] } },
    popular: ['❤️', '✓', '🦄'],
    extra: { en: { '✓': [null, 'tick'] }, tr: { '✓': ['onay işareti', 'tik'] } },
  },
  emojiTest: parseEmojiTest(EMOJI_TEST),
  unicode: parseUnicodeData(UNICODE_DATA),
  blocks: parseBlocks('# Blocks-18.0.0.txt\n2000..206F; General Punctuation\n'),
  scripts: parseScripts('0041..005A    ; Latin # L&  [26]\n0391..03A1    ; Greek\n0020 ; Common\n'),
  confusables: parseConfusables(
    '13AA ;\t0041 ;\tMA\t# ( Ꭺ → A ) CHEROKEE LETTER GO → LATIN CAPITAL LETTER A\n0041 ;\t0061 ;\tMA\n'
  ),
  gemoji: [{ emoji: '👍', aliases: ['+1', 'thumbsup'], tags: ['approve', 'ok'] }],
  entities: { '&check;': { characters: '✓' }, '&amp': { characters: '&' } },
  ann: {
    en: {
      '❤': { default: ['heart', 'love', 'red heart'], tts: ['red heart'] },
      '←': { default: ['arrow', 'left'], tts: ['left arrow'] },
      '–': { default: ['dash', 'en'], tts: ['en dash'] },
    },
    tr: { '❤': { default: ['kalp'], tts: ['kırmızı kalp'] } },
    ja: {},
  },
  der: { en: {}, tr: {}, ja: {} },
})

describe('build-data pipeline', () => {
  it('turns a small fixture of the sources into the expected data', () => {
    const data = buildData(source())
    expect(data.base.e).toEqual([
      ['❤️', [0], 1, 'HEAVY BLACK HEART', ''],
      ['👍', [1], 3, 'THUMBS UP SIGN', '+1 thumbsup'],
      ['✓', [7], 0, 'CHECK MARK', ''],
      ['←', [9], 0, 'LEFTWARDS ARROW', ''],
      ['↑', [9, 13], 0, 'UPWARDS ARROW', ''],
      ['–', [12], 0, 'EN DASH', ''],
    ])
    expect(data.base.bases).toEqual([0x1f44d])
    expect(data.base.popular).toEqual(['❤️', '✓'])
    expect(data.names.en['❤️']).toEqual(['red heart', 'heart', 'love'])
    expect(data.names.en['👍']).toEqual(['', 'approve', 'ok'])
    expect(data.names.en['✓']).toEqual(['', 'tick'])
    expect(data.names.en['←']).toEqual(['left arrow', 'arrow', 'left'])
    expect(data.names.tr['✓']).toEqual(['onay işareti', 'tik'])
    expect(data.names.tr['↑']).toEqual(['', 'ok'])
    expect(data.names.ja).toEqual({})
  })

  it('identify tables: front-coded names, algorithmic ranges, blocks, confusables, entities', () => {
    const u = buildData(source()).unicode
    // gap to the previous code point (base 36, empty for +1), shared prefix length, rest of the name
    expect(u.names.split('\n').slice(0, 4)).toEqual([
      '9,0,CHARACTER TABULATION',
      '6bt,0,EN DASH',
      'ak,0,LEFTWARDS ARROW',
      ',0,UPWARDS ARROW',
    ])
    expect(u.ranges).toBe(
      '4E00,9FFF,CJK UNIFIED IDEOGRAPH-\nF900,F901,CJK COMPATIBILITY IDEOGRAPH-'
    )
    expect(u.blocks).toBe('2000,206F,General Punctuation')
    expect(u.scripts).toBe('Latin,Greek')
    expect(u.confusables).toBe('13AA A')
    expect(u.entities).toEqual({ check: '✓' })
  })

  it('tsString escapes quotes and invisible characters', () => {
    expect(tsString(`it's "x"\u00a0\u200b`)).toBe(`'it\\'s "x"\\u{A0}\\u{200B}'`)
    expect(tsString('a\\b')).toBe("'a\\\\b'")
  })
})
