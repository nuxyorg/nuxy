// cspell:words Machado
import { describe, it, expect } from 'vitest'
import {
  exportCssVars,
  exportTailwind,
  gradient,
  harmonies,
  shades,
  SHADE_STEPS,
} from '../utils/palette.ts'
import { simulate, CVD_TYPES } from '../utils/cvd.ts'
import { inGamut, toOklch } from '../utils/convert.ts'
import { formatColor } from '../utils/format.ts'
import { rgb255 } from './helpers.ts'

const VIOLET = rgb255(0x7c, 0x3a, 0xed)
const hueDiff = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180)

describe('shades', () => {
  const scale = shades(VIOLET)

  it('11 steps 50 … 950, light to dark, all in sRGB', () => {
    expect(scale.map((s) => s.step)).toEqual([...SHADE_STEPS])
    expect(SHADE_STEPS).toEqual([50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950])
    const ls = scale.map((s) => toOklch(s.color)[0])
    for (let i = 1; i < ls.length; i++) expect(ls[i]).toBeLessThan(ls[i - 1])
    for (const s of scale) expect(inGamut(s.color)).toBe(true)
  })

  it('the input sits on the step with the closest lightness, unchanged', () => {
    const base = scale.filter((s) => s.base)
    expect(base).toHaveLength(1)
    expect(base[0].step).toBe(600)
    expect(formatColor(base[0].color, 'hex')).toBe('#7c3aed')
  })

  it('keeps the hue (perceptual: in OKLCH)', () => {
    const h = toOklch(VIOLET)[2]
    for (const s of scale.slice(1, -1)) expect(hueDiff(toOklch(s.color)[2], h)).toBeLessThan(4)
  })

  it('a gray gives a gray scale', () => {
    for (const s of shades(rgb255(128, 128, 128))) expect(toOklch(s.color)[1]).toBeLessThan(0.002)
  })
})

describe('harmonies', () => {
  it('rotates the OKLCH hue, keeping lightness', () => {
    const h = toOklch(VIOLET)[2]
    const list = harmonies(VIOLET)
    expect(list.map((x) => x.id)).toEqual([
      'complementary',
      'analogousMinus',
      'analogousPlus',
      'triadic1',
      'triadic2',
      'split1',
      'split2',
    ])
    const offsets = [180, -30, 30, 120, 240, 150, 210]
    list.forEach((x, i) => {
      expect(inGamut(x.color)).toBe(true)
      expect(hueDiff(toOklch(x.color)[2], (h + offsets[i] + 360) % 360)).toBeLessThan(3)
      expect(Math.abs(toOklch(x.color)[0] - toOklch(VIOLET)[0])).toBeLessThan(0.03)
    })
  })
})

describe('gradient and export', () => {
  it('CSS gradient interpolated in OKLCH', () => {
    expect(gradient(rgb255(255, 136, 0), VIOLET)).toBe(
      'linear-gradient(in oklch, #ff8800, #7c3aed)'
    )
    expect(gradient(rgb255(255, 136, 0), VIOLET, { hexCase: 'upper' })).toBe(
      'linear-gradient(in oklch, #FF8800, #7C3AED)'
    )
  })

  it('CSS variables block --name-50 … --name-950', () => {
    const css = exportCssVars(shades(VIOLET), 'brand')
    const lines = css.split('\n')
    expect(lines[0]).toBe(':root {')
    expect(lines.at(-1)).toBe('}')
    expect(lines).toHaveLength(13)
    expect(lines[1]).toMatch(/^ {2}--brand-50: #[0-9a-f]{6};$/)
    expect(lines[7]).toBe('  --brand-600: #7c3aed;')
    expect(lines[11]).toMatch(/^ {2}--brand-950: /)
  })

  it('Tailwind v4 is an @theme block, v3 a config object', () => {
    const v4 = exportTailwind(shades(VIOLET), 'brand', '4')
    expect(v4.split('\n')[0]).toBe('@theme {')
    expect(v4).toContain('  --color-brand-600: #7c3aed;')
    const v3 = exportTailwind(shades(VIOLET), 'brand', '3')
    expect(v3).toContain("      brand: {\n        50: '#")
    expect(v3).toContain("        600: '#7c3aed',")
    expect(v3.startsWith('// tailwind.config.js → theme.extend.colors')).toBe(true)
  })
})

describe('color-vision deficiency (Machado 2009)', () => {
  it('four simulations', () => {
    expect(CVD_TYPES).toEqual(['protanopia', 'deuteranopia', 'tritanopia', 'achromatopsia'])
  })

  it('leaves white, black and grays unchanged', () => {
    for (const type of CVD_TYPES) {
      for (const v of [0, 128, 255]) {
        expect(formatColor(simulate(rgb255(v, v, v), type), 'hex')).toBe(
          formatColor(rgb255(v, v, v), 'hex')
        )
      }
    }
  })

  it('red and green become hard to tell apart for protanopia and deuteranopia', () => {
    for (const type of ['protanopia', 'deuteranopia'] as const) {
      const red = simulate(rgb255(255, 0, 0), type)
      const green = simulate(rgb255(0, 128, 0), type)
      // Hue angle in OKLCH: both end up yellow-ish (within 40°).
      expect(hueDiff(toOklch(red)[2], toOklch(green)[2])).toBeLessThan(40)
    }
  })

  it('achromatopsia gives a gray of the same luminance', () => {
    const g = simulate(rgb255(255, 136, 0), 'achromatopsia')
    expect(toOklch(g)[1]).toBeLessThan(0.001)
    expect(inGamut(g)).toBe(true)
  })
})
