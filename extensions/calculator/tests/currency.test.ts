// cspell:words avro dolar frank lirası sterlin türk
import { describe, it, expect } from 'vitest'
import {
  CURRENCIES,
  crossRate,
  convertCurrency,
  formatAmount,
  lookupCurrency,
  minorUnits,
  parseCurrencyQuery,
} from '../currency.ts'
import type { RateTable } from '../types.ts'

const ecb: RateTable = {
  source: 'ecb',
  base: 'EUR',
  date: '2026-11-23',
  fetchedAt: 0,
  rates: { EUR: 1, USD: 1.0939, TRY: 55.3405, JPY: 174.01, GBP: 0.83673 },
}

describe('currency table', () => {
  it('maps every symbol and alias to exactly one entry', () => {
    const seen = new Map<string, string>()
    const clashes: string[] = []
    for (const c of CURRENCIES) {
      for (const name of [c.code, ...c.symbols, ...Object.values(c.aliases).flat()]) {
        const n = name.toLowerCase()
        const prev = seen.get(n)
        if (prev && prev !== c.code) clashes.push(`${n}: ${prev} / ${c.code}`)
        seen.set(n, c.code)
      }
    }
    expect(clashes).toEqual([])
  })

  it('lists aliases in en, tr and ja', () => {
    const usd = CURRENCIES.find((c) => c.code === 'USD')!
    expect(Object.keys(usd.aliases).sort()).toEqual(['en', 'ja', 'tr'])
  })
})

describe('lookupCurrency', () => {
  it('reads ISO codes case-insensitively', () => {
    expect(lookupCurrency('usd', 'en')).toEqual(['USD'])
    expect(lookupCurrency('TRY', 'en')).toEqual(['TRY'])
    expect(lookupCurrency('Eur', 'en')).toEqual(['EUR'])
  })

  it('reads symbols', () => {
    expect(lookupCurrency('€', 'en')).toEqual(['EUR'])
    expect(lookupCurrency('£', 'en')).toEqual(['GBP'])
    expect(lookupCurrency('₺', 'en')).toEqual(['TRY'])
    expect(lookupCurrency('₽', 'en')).toEqual(['RUB'])
    expect(lookupCurrency('₹', 'en')).toEqual(['INR'])
    expect(lookupCurrency('₩', 'en')).toEqual(['KRW'])
    expect(lookupCurrency('C$', 'en')).toEqual(['CAD'])
    expect(lookupCurrency('R$', 'en')).toEqual(['BRL'])
  })

  it('reads localised names in en, tr and ja whatever the UI language', () => {
    const cases: Record<string, string> = {
      dollars: 'USD',
      dolar: 'USD',
      ドル: 'USD',
      euro: 'EUR',
      euros: 'EUR',
      avro: 'EUR',
      ユーロ: 'EUR',
      tl: 'TRY',
      lira: 'TRY',
      'türk lirası': 'TRY',
      リラ: 'TRY',
      sterlin: 'GBP',
      sterling: 'GBP',
      ポンド: 'GBP',
      yen: 'JPY',
      円: 'JPY',
      frank: 'CHF',
      yuan: 'CNY',
      人民元: 'CNY',
    }
    for (const [name, code] of Object.entries(cases)) {
      expect(lookupCurrency(name, 'en'), name).toEqual([code])
    }
  })

  it('resolves $ by the locale region, offering USD as the alternative', () => {
    expect(lookupCurrency('$', 'en')).toEqual(['USD'])
    expect(lookupCurrency('$', 'en-US')).toEqual(['USD'])
    expect(lookupCurrency('$', 'tr')).toEqual(['USD'])
    expect(lookupCurrency('$', 'en-CA')).toEqual(['CAD', 'USD'])
    expect(lookupCurrency('$', 'en-AU')).toEqual(['AUD', 'USD'])
  })

  it('reads ¥ as JPY in ja and asks (JPY or CNY) elsewhere', () => {
    expect(lookupCurrency('¥', 'ja')).toEqual(['JPY'])
    expect(lookupCurrency('¥', 'ja-JP')).toEqual(['JPY'])
    expect(lookupCurrency('¥', 'en')).toEqual(['JPY', 'CNY'])
    expect(lookupCurrency('¥', 'zh-CN')).toEqual(['CNY', 'JPY'])
  })

  it('rejects unknown names', () => {
    expect(lookupCurrency('km', 'en')).toBeNull()
    expect(lookupCurrency('hello', 'en')).toBeNull()
    expect(lookupCurrency('', 'en')).toBeNull()
  })
})

describe('parseCurrencyQuery', () => {
  const p = (q: string, locale = 'en') => parseCurrencyQuery(q, locale)

  it('parses "<amount> <cur> to|in|into|->|→ <cur>"', () => {
    for (const q of [
      '100 usd to try',
      '100 usd in tl',
      '100 USD into TRY',
      '100 usd -> try',
      '100 usd → try',
      '100usd to try',
      '100$ → ₺',
      '$100 to ₺',
      '100 dolar kaç tl',
    ]) {
      expect(p(q), q).toMatchObject({ amount: 100, from: ['USD'], to: ['TRY'] })
    }
  })

  it('accepts a missing connector ("50 eur usd") and names ("50€ in dollars")', () => {
    expect(p('50 eur usd')).toMatchObject({ amount: 50, from: ['EUR'], to: ['USD'] })
    expect(p('50€ in dollars')).toMatchObject({ amount: 50, from: ['EUR'], to: ['USD'] })
    expect(p('1000 円 to ドル')).toMatchObject({ amount: 1000, from: ['JPY'], to: ['USD'] })
    expect(p('100 türk lirası to euro')).toMatchObject({ from: ['TRY'], to: ['EUR'] })
  })

  it('reads k / m suffixes and both decimal styles', () => {
    expect(p('1,5k usd to eur')?.amount).toBe(1500)
    expect(p('1.5k usd to eur')?.amount).toBe(1500)
    expect(p('2m try to usd')?.amount).toBe(2_000_000)
    expect(p('1,5 usd to eur')?.amount).toBe(1.5)
    expect(p('1,000 usd to eur')?.amount).toBe(1000)
    expect(p('2.25 usd to eur')?.amount).toBe(2.25)
  })

  it('answers "usd try" with the rate for one unit', () => {
    expect(p('usd try')).toMatchObject({ amount: 1, from: ['USD'], to: ['TRY'], explicit: false })
    expect(p('eur to usd')).toMatchObject({ amount: 1, from: ['EUR'], to: ['USD'] })
  })

  it('keeps the locale-dependent symbol candidates', () => {
    expect(p('100 ¥ to usd', 'en')).toMatchObject({ from: ['JPY', 'CNY'] })
    expect(p('100 ¥ to usd', 'ja')).toMatchObject({ from: ['JPY'] })
    expect(p('100 $ to eur', 'en-CA')).toMatchObject({ from: ['CAD', 'USD'] })
  })

  it('accepts any ISO 4217 code when an amount is given', () => {
    expect(p('100 aed to try')).toMatchObject({ from: ['AED'], to: ['TRY'] })
  })

  it('does not take unit conversions, plain text or arithmetic', () => {
    for (const q of [
      '100 km to mi',
      '5 kg to lb',
      '-40 c to f',
      '1 gb to mb',
      '100 usd',
      'usd',
      '2 + 2',
      'hello world',
      '5m tea',
      '100 usd + 20 eur',
      'all try',
      '',
    ]) {
      expect(p(q), q).toBeNull()
    }
  })

  it('rejects a conversion to the same currency', () => {
    expect(p('100 usd to dollars')).toBeNull()
  })
})

describe('conversion', () => {
  it('pivots through the table base (TRY → JPY through EUR)', () => {
    expect(crossRate('TRY', 'JPY', ecb)).toBeCloseTo(174.01 / 55.3405, 9)
    expect(convertCurrency(1000, 'TRY', 'JPY', ecb)).toBeCloseTo((1000 * 174.01) / 55.3405, 6)
    expect(convertCurrency(1, 'EUR', 'USD', ecb)).toBeCloseTo(1.0939, 9)
    expect(convertCurrency(1.0939, 'USD', 'EUR', ecb)).toBeCloseTo(1, 9)
  })

  it('returns null when the table lacks a currency', () => {
    expect(crossRate('USD', 'AED', ecb)).toBeNull()
    expect(convertCurrency(1, 'AED', 'USD', ecb)).toBeNull()
  })
})

describe('formatting', () => {
  it('knows the minor units (JPY 0, USD 2, KWD 3)', () => {
    expect(minorUnits('JPY')).toBe(0)
    expect(minorUnits('USD')).toBe(2)
    expect(minorUnits('KWD')).toBe(3)
  })

  it('formats with the locale and the target currency minor units', () => {
    expect(formatAmount(5059, 'TRY', 'en')).toBe('5,059.00')
    expect(formatAmount(5059, 'TRY', 'tr')).toBe('5.059,00')
    expect(formatAmount(1234.56, 'JPY', 'en')).toBe('1,235')
    expect(formatAmount(1.23456, 'KWD', 'en')).toBe('1.235')
  })
})
