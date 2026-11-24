// cspell:words normalises Ottosson
import { describe, it, expect } from 'vitest'
import {
  deltaEOK,
  fromHsl,
  fromHwb,
  fromLab,
  fromLch,
  fromOklab,
  fromOklch,
  fromP3,
  fromXyz50,
  fromXyz65,
  inGamut,
  toGamut,
  toHsl,
  toHwb,
  toLab,
  toLch,
  toOklab,
  toOklch,
  toP3,
  toXyz50,
  toXyz65,
} from '../utils/convert.ts'
import type { Color } from '../types.ts'
import { randomColors, rgb255 } from './helpers.ts'

const RED = rgb255(255, 0, 0)
const WHITE = rgb255(255, 255, 255)
const ORANGE = rgb255(255, 136, 0)

function close(actual: number[], expected: number[], tolerance: number): void {
  expect(actual).toHaveLength(expected.length)
  actual.forEach((v, i) => expect(Math.abs(v - expected[i])).toBeLessThanOrEqual(tolerance))
}

function same(a: Color, b: Color, tolerance = 1e-6): void {
  close([a.r, a.g, a.b, a.alpha], [b.r, b.g, b.b, b.alpha], tolerance)
}

describe('convert: reference values', () => {
  it('sRGB red in OKLab / OKLCH (Ottosson, CSS Color 4)', () => {
    close(toOklab(RED), [0.62796, 0.22486, 0.12585], 2e-4)
    close(toOklch(RED), [0.62796, 0.25768, 29.2339], 2e-3)
  })

  it('white is L = 1 with no chroma; its hue is reported as 0', () => {
    close(toOklab(WHITE), [1, 0, 0], 1e-4)
    close(toLab(WHITE), [100, 0, 0], 1e-2)
    expect(toOklch(WHITE)[2]).toBe(0)
  })

  it('sRGB red in CIE Lab / LCH (D50, Bradford), as in CSS Color 4', () => {
    close(toLab(RED), [54.29, 80.82, 69.88], 0.1)
    close(toLch(RED), [54.29, 106.84, 40.85], 0.1)
  })

  it('XYZ D65 of white is the D65 white point', () => {
    close(toXyz65(WHITE), [0.3127 / 0.329, 1, (1 - 0.3127 - 0.329) / 0.329], 1e-9)
    close(toXyz50(WHITE), [0.3457 / 0.3585, 1, (1 - 0.3457 - 0.3585) / 0.3585], 1e-9)
  })

  it('sRGB red in Display P3', () => {
    close(toP3(RED), [0.9175, 0.2003, 0.1386], 2e-4)
    const p3Red = fromP3(1, 0, 0)
    expect(inGamut(p3Red)).toBe(false)
    close([p3Red.r, p3Red.g, p3Red.b], [1.0931, -0.2267, -0.1501], 1e-3)
  })

  it('#7c3aed is oklch(0.541 0.247 293)', () => {
    close(toOklch(rgb255(0x7c, 0x3a, 0xed)), [0.541, 0.247, 293], 0.6)
    const [l, c] = toOklch(rgb255(0x7c, 0x3a, 0xed))
    expect(Math.abs(l - 0.541)).toBeLessThan(0.001)
    expect(Math.abs(c - 0.247)).toBeLessThan(0.002)
  })

  it('HSL and HWB of #ff8800', () => {
    close(toHsl(ORANGE), [32, 100, 50], 0.01)
    close(toHwb(ORANGE), [32, 0, 0], 0.01)
    expect(toHsl(rgb255(128, 128, 128))).toEqual([0, 0, expect.closeTo(50.2, 1)])
  })

  it('HWB normalises whiteness + blackness over 100% to a gray', () => {
    same(fromHwb(0, 60, 60), { r: 0.5, g: 0.5, b: 0.5, alpha: 1 })
  })
})

describe('convert: round trips', () => {
  const colors = [...randomColors(300), RED, WHITE, rgb255(0, 0, 0), rgb255(0, 0, 255)]

  it.each([
    ['OKLab', (c: Color) => fromOklab(...toOklab(c), c.alpha)],
    ['OKLCH', (c: Color) => fromOklch(...toOklch(c), c.alpha)],
    ['Lab', (c: Color) => fromLab(...toLab(c), c.alpha)],
    ['LCH', (c: Color) => fromLch(...toLch(c), c.alpha)],
    ['HSL', (c: Color) => fromHsl(...toHsl(c), c.alpha)],
    ['HWB', (c: Color) => fromHwb(...toHwb(c), c.alpha)],
    ['Display P3', (c: Color) => fromP3(...toP3(c), c.alpha)],
    ['XYZ D65', (c: Color) => fromXyz65(...toXyz65(c), c.alpha)],
    ['XYZ D50', (c: Color) => fromXyz50(...toXyz50(c), c.alpha)],
  ])('sRGB → %s → sRGB is exact to 1e-6', (_name, trip) => {
    for (const c of colors) same(trip(c), c)
  })

  it('keeps colors outside sRGB through OKLCH and Display P3', () => {
    const wide = fromOklch(0.7, 0.35, 150)
    expect(inGamut(wide)).toBe(false)
    close(toOklch(wide), [0.7, 0.35, 150], 1e-6)
    same(fromP3(...toP3(wide)), wide)
  })
})

describe('convert: gamut mapping (CSS Color 4)', () => {
  it('leaves sRGB colors alone', () => {
    same(toGamut(ORANGE), ORANGE, 0)
  })

  it('maps a vivid OKLCH color into sRGB, keeping lightness and hue', () => {
    const vivid = fromOklch(0.7, 0.4, 30)
    expect(inGamut(vivid)).toBe(false)
    const mapped = toGamut(vivid)
    expect(inGamut(mapped)).toBe(true)
    const [l, c, h] = toOklch(mapped)
    expect(Math.abs(l - 0.7)).toBeLessThan(0.03)
    expect(Math.abs(h - 30)).toBeLessThan(3)
    expect(c).toBeLessThan(0.4)
    expect(c).toBeGreaterThan(0.15)
  })

  it('maps lightness ≥ 1 to white and ≤ 0 to black', () => {
    same(toGamut(fromOklch(1.2, 0.2, 100)), WHITE, 1e-9)
    same(toGamut(fromOklch(0, 0.2, 100)), rgb255(0, 0, 0), 1e-3)
  })

  it('every random OKLCH color ends up in gamut', () => {
    for (let i = 0; i < 200; i++) {
      const c = fromOklch((i % 20) / 19, ((i * 7) % 40) / 100, (i * 37) % 360)
      expect(inGamut(toGamut(c))).toBe(true)
    }
  })

  it('ΔE OK is the OKLab distance', () => {
    expect(deltaEOK(RED, RED)).toBe(0)
    expect(deltaEOK(WHITE, rgb255(0, 0, 0))).toBeCloseTo(1, 3)
  })
})
