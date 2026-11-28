/* cspell:disable -- Turkish/English number words. */
import { describe, it, expect } from 'vitest'
import { numbersToDigits } from '../utils/numbers.ts'

describe('numbersToDigits', () => {
  it.each([
    ['yedi kere on beş', '7 kere 15'],
    ['yedi kere on beş kaç eder?', '7 kere 15 kaç eder?'],
    ['yüz yirmi üç artı bin dokuz yüz', '123 artı 1900'],
    ['iki bin yirmi altı', '2026'],
    ['üç milyon iki yüz bin', '3200000'],
    ['iki buçuk kilo kaç lb', '2.5 kilo kaç lb'],
    ['onbeş çarpı yirmibeş', '15 çarpı 25'],
    ['İKİ YÜZ bölü sekiz', '200 bölü 8'],
    ['on dakika sonra çayı hatırlat', '10 dakika sonra çayı hatırlat'],
    ['yüz dolar kaç TL', '100 dolar kaç TL'],
  ])('Turkish: %s → %s', (input, expected) => {
    expect(numbersToDigits(input)).toBe(expected)
  })

  it.each([
    ['seven times fifteen', '7 times 15'],
    ['twenty-five plus one hundred and five', '25 plus 105'],
    ['three thousand four hundred', '3400'],
    ['what is twelve divided by four?', 'what is 12 divided by 4?'],
  ])('English: %s → %s', (input, expected) => {
    expect(numbersToDigits(input)).toBe(expected)
  })

  it('keeps separate numbers apart instead of adding them', () => {
    expect(numbersToDigits('beş on')).toBe('5 10')
    expect(numbersToDigits('yüz yüz')).toBe('100 100')
  })

  it('leaves English "on" and words that only contain number words alone', () => {
    expect(numbersToDigits('remind me on friday')).toBe('remind me on friday')
    expect(numbersToDigits('turn on the lights')).toBe('turn on the lights')
    expect(numbersToDigits('ankara hava nasıl')).toBe('ankara hava nasıl')
    expect(numbersToDigits('often money tone')).toBe('often money tone')
  })

  it('keeps digits, punctuation and spacing as typed', () => {
    expect(numbersToDigits('8 kere 84')).toBe('8 kere 84')
    expect(numbersToDigits('  yedi  kere   üç, ')).toBe('  7  kere   3, ')
  })
})
