// cspell:words rebeccapurple RebeccaPurple notacolor
import { describe, it, expect } from 'vitest'
import { isConfident, parseColor, parseQuery } from '../utils/parse.ts'
import { formatColor, PARSEABLE_FORMATS } from '../utils/format.ts'
import { toOklch } from '../utils/convert.ts'
import type { Color } from '../types.ts'
import { channelDiff, randomColors, rgb255 } from './helpers.ts'

const ORANGE = rgb255(255, 136, 0)
const RED = rgb255(255, 0, 0)
const hex = (c: Color | null) => (c ? formatColor(c, 'hex') : null)

function near(text: string, expected: Color, tolerance = 0.6): void {
  const c = parseColor(text)
  expect(c, text).not.toBeNull()
  expect(channelDiff(c!, expected), text).toBeLessThanOrEqual(tolerance)
  expect(Math.abs(c!.alpha - expected.alpha), text).toBeLessThan(0.01)
}

describe('parseColor: hex', () => {
  it.each([
    ['#f80', '#ff8800'],
    ['#F80', '#ff8800'],
    ['#ff8800', '#ff8800'],
    ['ff8800', '#ff8800'],
    ['#f80c', '#ff8800cc'],
    ['#ff880080', '#ff880080'],
    ['ff880080', '#ff880080'],
  ])('%s → %s', (input, out) => expect(hex(parseColor(input))).toBe(out))

  it('rejects malformed hex', () => {
    for (const s of ['#ff880', '#ggg', '#', 'f80', '#ff8800001']) expect(parseColor(s)).toBeNull()
  })
})

describe('parseColor: CSS Color 4 functions', () => {
  it.each([
    'rgb(255 136 0)',
    'rgb(255, 136, 0)',
    'rgba(255,136,0)',
    'RGB(255 136 0)',
    'rgb(100% 53.33% 0%)',
    'rgb(255 136 0 / 1)',
    'hsl(32 100% 50%)',
    'hsl(32deg, 100%, 50%)',
    'hsla(32 100% 50% / 100%)',
    'hsl(0.08889turn 100% 50%)',
    'hsl(35.556grad 100% 50%)',
    'hsl(0.5585rad 100% 50%)',
    'hsl(32 100 50)',
    'hwb(32 0% 0%)',
  ])('%s is #ff8800', (input) => near(input, ORANGE))

  it.each([
    'lab(54.29 80.82 69.88)',
    'lab(54.29% 80.82 69.88)',
    'lch(54.29 106.84 40.85)',
    'lch(54.29 106.84 40.85deg)',
    'oklab(0.628 0.2249 0.1258)',
    'oklab(62.8% 56.2% 31.45%)',
    'oklch(0.628 0.2577 29.23)',
    'oklch(62.8% 64.4% 29.23)',
    'color(srgb 1 0 0)',
    'color(srgb-linear 1 0 0)',
    'color(display-p3 0.9175 0.2003 0.1386)',
    'color(xyz-d65 0.4124 0.2126 0.0193)',
  ])('%s is red', (input) => near(input, RED, 1))

  it('alpha as a number or a percentage, legacy and modern', () => {
    expect(parseColor('rgb(255 136 0 / 50%)')?.alpha).toBeCloseTo(0.5)
    expect(parseColor('rgba(255, 136, 0, 0.25)')?.alpha).toBeCloseTo(0.25)
    expect(parseColor('hsl(32 100% 50% / .5)')?.alpha).toBeCloseTo(0.5)
    expect(parseColor('oklch(0.7 0.1 40 / 20%)')?.alpha).toBeCloseTo(0.2)
    expect(parseColor('rgb(255 136 0 / 150%)')?.alpha).toBe(1)
  })

  it('`none` components count as zero', () => {
    near('rgb(none 136 0)', rgb255(0, 136, 0))
    near('hsl(none 0% 50%)', rgb255(128, 128, 128))
    expect(toOklch(parseColor('oklch(0.7 0.1 none)')!)[0]).toBeCloseTo(0.7, 3)
    expect(parseColor('rgb(255 136 0 / none)')?.alpha).toBe(0)
  })

  it('keeps colors outside sRGB (no clipping while parsing)', () => {
    const c = parseColor('color(display-p3 1 0 0)')!
    expect(c.r).toBeGreaterThan(1)
    expect(c.g).toBeLessThan(0)
  })

  it('rejects invalid input', () => {
    for (const s of [
      '',
      'rgb(1 2)',
      'rgb(1 2 3 4)',
      'rgb(1, 2 3)',
      'hsl(foo)',
      'oklch(0.5 0.1)',
      'color(rec2020 1 0 0)',
      'notacolor',
      'rgb(255 136 0',
      'lab()',
    ])
      expect(parseColor(s), s).toBeNull()
  })
})

describe('parseColor: names, Tailwind, integers, triples', () => {
  it('CSS named colors, any case; transparent has alpha 0', () => {
    expect(hex(parseColor('tomato'))).toBe('#ff6347')
    expect(hex(parseColor('RebeccaPurple'))).toBe('#663399')
    expect(hex(parseColor('rebeccapurple'))).toBe('#663399')
    expect(parseColor('transparent')?.alpha).toBe(0)
  })

  it('Tailwind names follow the chosen palette version', () => {
    expect(hex(parseColor('orange-500', { tailwindVersion: '3' }))).toBe('#f97316')
    expect(hex(parseColor('violet-600', { tailwindVersion: '3' }))).toBe('#7c3aed')
    const v4 = toOklch(parseColor('orange-500', { tailwindVersion: '4' })!)
    expect(v4[0]).toBeCloseTo(0.705, 3)
    expect(v4[1]).toBeCloseTo(0.213, 3)
    expect(v4[2]).toBeCloseTo(47.604, 1)
    expect(parseColor('slate-950')).not.toBeNull()
    expect(parseColor('orange-501')).toBeNull()
    expect(parseColor('nope-500')).toBeNull()
  })

  it('integers: Android ARGB, 0xRRGGBB and decimal RGB', () => {
    expect(hex(parseColor('0xFFFF8800'))).toBe('#ff8800')
    expect(hex(parseColor('0x80FF8800'))).toBe('#ff880080')
    expect(hex(parseColor('0xff8800'))).toBe('#ff8800')
    expect(hex(parseColor('16746496'))).toBe('#ff8800')
    expect(parseColor('0xFFFFFFFFF')).toBeNull()
  })

  it('bare triples 255,136,0', () => {
    expect(hex(parseColor('255,136,0'))).toBe('#ff8800')
    expect(hex(parseColor('255, 136, 0'))).toBe('#ff8800')
    expect(parseColor('256,0,0')).toBeNull()
  })
})

describe('parseQuery', () => {
  it('empty, color, pair and invalid', () => {
    expect(parseQuery('  ')).toEqual({ kind: 'empty' })
    expect(parseQuery('#ff8800')).toMatchObject({ kind: 'color' })
    expect(parseQuery('nope')).toEqual({ kind: 'invalid' })
    const pair = parseQuery('#222 on #ff8800')
    expect(pair.kind).toBe('pair')
    if (pair.kind !== 'pair') return
    expect(hex(pair.fg)).toBe('#222222')
    expect(hex(pair.bg)).toBe('#ff8800')
    expect(parseQuery('white ON oklch(0.6 0.2 30)').kind).toBe('pair')
    expect(parseQuery('#fff on nope')).toEqual({ kind: 'invalid' })
  })
})

describe('isConfident (omnibar answers)', () => {
  it('answers unambiguous notations', () => {
    for (const s of [
      '#ff8800',
      '#f80',
      'rgb(255 136 0)',
      'oklch(0.7 0.1 40)',
      'color(display-p3 1 0 0)',
      'orange-500',
      '0xFFFF8800',
      '#222 on #fff',
    ])
      expect(isConfident(s), s).toBe(true)
  })

  it('stays silent for words, bare numbers and bare hex', () => {
    for (const s of ['tomato', 'red', 'ff8800', '16746496', '255,136,0', 'nope', '#ff880'])
      expect(isConfident(s), s).toBe(false)
  })
})

describe('round trips between every pair of formats', () => {
  const colors = [
    ...randomColors(120, 11),
    ORANGE,
    RED,
    rgb255(0, 0, 0),
    rgb255(255, 255, 255),
    rgb255(128, 128, 128),
    rgb255(0x7c, 0x3a, 0xed),
    rgb255(255, 136, 0, 0.5),
  ]

  it('every format is stable: format → parse → format gives the same text', () => {
    for (const c of colors) {
      for (const f of PARSEABLE_FORMATS) {
        const text = formatColor(c, f)
        const back = parseColor(text)
        expect(back, text).not.toBeNull()
        expect(formatColor(back!, f), text).toBe(text)
      }
    }
  })

  it('A → B → hex is the original hex within rounding, for every pair', () => {
    let exact = 0
    let total = 0
    for (const c of colors) {
      const original = formatColor(c, 'hex')
      for (const a of PARSEABLE_FORMATS) {
        const viaA = parseColor(formatColor(c, a))!
        for (const b of PARSEABLE_FORMATS) {
          const viaB = parseColor(formatColor(viaA, b))!
          const back = parseColor(formatColor(viaB, 'hex'))!
          expect(channelDiff(back, c), `${original} ${a} → ${b}`).toBeLessThanOrEqual(1.0001)
          total++
          if (formatColor(viaB, 'hex') === original) exact++
        }
      }
    }
    // At most 1 trip in 1000 lands one step (1/255) away, on a rounding boundary.
    expect(total - exact).toBeLessThanOrEqual(total / 1000)
  })
})
