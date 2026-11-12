// cspell:words centilitre centilitres centimetre centimetres degc degf floz gibibyte gibibytes kibibyte kibibytes kilometre kilometres mebibyte mebibytes millilitre millilitres millimetre millimetres notgoodextensions sqcm sqft sqkm sqmi
import { describe, it, expect } from 'vitest'
import {
  UNIT_CATEGORIES,
  convertUnits,
  formatNumber,
  lookupUnit,
  parseConversion,
} from '../units.ts'

describe('unit table', () => {
  it('maps every symbol and alias to exactly one unit', () => {
    const seen = new Map<string, string>()
    const clashes: string[] = []
    for (const [category, def] of Object.entries(UNIT_CATEGORIES)) {
      for (const [key, unit] of Object.entries(def.units)) {
        for (const name of [key, unit.symbol, ...unit.aliases]) {
          const n = name.toLowerCase()
          const owner = `${category}.${key}`
          const prev = seen.get(n)
          if (prev && prev !== owner) clashes.push(`${n}: ${prev} / ${owner}`)
          seen.set(n, owner)
        }
      }
    }
    expect(clashes).toEqual([])
  })

  it('reads "ms" as milliseconds (not metres per second)', () => {
    expect(lookupUnit('ms')).toMatchObject({ category: 'time', key: 'ms' })
    expect(lookupUnit('m/s')).toMatchObject({ category: 'speed', key: 'mps' })
  })
})

describe('parseConversion', () => {
  it('parses "<value> <unit> to|in|into|-> <unit>"', () => {
    for (const q of [
      '100 km to mi',
      '100 km in mi',
      '100km into miles',
      '100 km -> mi',
      '100 km → mi',
    ]) {
      expect(parseConversion(q), q).toMatchObject({
        value: 100,
        from: { category: 'length', key: 'km' },
        to: { category: 'length', key: 'mi' },
      })
    }
  })

  it('needs a target unit (so "5m tea" or "100 km" stay with other providers)', () => {
    expect(parseConversion('100 km')).toBeNull()
    expect(parseConversion('5m tea')).toBeNull()
  })

  it('handles "in" as both the inch unit and the connector', () => {
    expect(parseConversion('5 in in cm')).toMatchObject({
      from: { key: 'in' },
      to: { key: 'cm' },
    })
    expect(parseConversion('12 in to cm')).toMatchObject({ value: 12, from: { key: 'in' } })
  })

  it('accepts negative values (temperatures)', () => {
    expect(parseConversion('-40 c to f')).toMatchObject({ value: -40 })
  })

  it('reads a decimal comma, and a comma before exactly three digits as thousands', () => {
    expect(parseConversion('1,5 km to m')?.value).toBe(1.5)
    expect(parseConversion('1,000 m to km')?.value).toBe(1000)
    expect(parseConversion('2.25 kg to g')?.value).toBe(2.25)
  })

  it('accepts multi-word units and symbols', () => {
    expect(parseConversion('3 square feet to m2')).toMatchObject({
      from: { key: 'ft2' },
      to: { key: 'm2' },
    })
    expect(parseConversion('60 miles per hour to km/h')).toMatchObject({
      from: { key: 'mph' },
      to: { key: 'kph' },
    })
    expect(parseConversion('12 fl oz to ml')).toMatchObject({ from: { key: 'floz' } })
  })

  it('rejects mixed categories, unknown units and non-numbers', () => {
    expect(parseConversion('5 kg to m')).toBeNull()
    expect(parseConversion('5 abc to xyz')).toBeNull()
    expect(parseConversion('km to mi')).toBeNull()
    expect(parseConversion('')).toBeNull()
  })

  it('is case-insensitive', () => {
    expect(parseConversion('1 GB TO MB')).toMatchObject({ from: { key: 'gb' }, to: { key: 'mb' } })
  })
})

describe('convertUnits', () => {
  const conv = (q: string) => {
    const p = parseConversion(q)!
    return convertUnits(p.value, p.from, p.to)
  }

  it('converts linear units', () => {
    expect(conv('1 km to m')).toBeCloseTo(1000, 9)
    expect(conv('100 km to mi')).toBeCloseTo(62.1371, 4)
    expect(conv('1 lb to g')).toBeCloseTo(453.592, 3)
    expect(conv('500 ms to s')).toBeCloseTo(0.5, 9)
    expect(conv('1 gib to mb')).toBeCloseTo(1073.741824, 6)
  })

  it('converts temperatures with offsets', () => {
    expect(conv('0 c to f')).toBeCloseTo(32, 9)
    expect(conv('100 c to f')).toBeCloseTo(212, 9)
    expect(conv('-40 c to f')).toBeCloseTo(-40, 9)
    expect(conv('0 k to c')).toBeCloseTo(-273.15, 9)
    expect(conv('32 f to c')).toBeCloseTo(0, 9)
  })
})

describe('formatNumber', () => {
  it('drops floating-point noise and trailing zeros', () => {
    expect(formatNumber(1000)).toBe('1000')
    expect(formatNumber(0.1 + 0.2)).toBe('0.3')
    expect(formatNumber(100_000 / 1609.344)).toBe('62.13711922')
    expect(formatNumber(-40)).toBe('-40')
  })

  it('keeps very small and very large values readable', () => {
    expect(formatNumber(0.000001)).toBe('0.000001')
    expect(formatNumber(1e21)).toBe('1e+21')
  })
})
