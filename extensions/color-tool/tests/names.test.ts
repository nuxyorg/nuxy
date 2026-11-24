// cspell:words aliceblue yellowgreen rebeccapurple
import { describe, it, expect } from 'vitest'
import { CSS_NAMES, nearestCss, nearestTailwind, tailwindColor } from '../utils/names.ts'
import { TAILWIND_SHADES, TAILWIND_V3, TAILWIND_V4 } from '../utils/tailwind-data.ts'
import { closestToken, THEME_TOKENS, themeTokens } from '../utils/theme.ts'
import { formatColor } from '../utils/format.ts'
import { rgb255 } from './helpers.ts'

describe('CSS named colors', () => {
  it('has all 148 CSS Color 4 names (plus transparent)', () => {
    expect(Object.keys(CSS_NAMES)).toHaveLength(149)
    expect(CSS_NAMES.aliceblue).toBe('f0f8ff')
    expect(CSS_NAMES.yellowgreen).toBe('9acd32')
    expect(CSS_NAMES.rebeccapurple).toBe('663399')
  })

  it('the nearest name of an exact named color is itself, ΔE 0', () => {
    expect(nearestCss(rgb255(0xff, 0x63, 0x47))).toMatchObject({ name: 'tomato', deltaE: 0 })
  })

  it('a near color gets a small ΔE (× 100 OKLab)', () => {
    const m = nearestCss(rgb255(0xfe, 0x64, 0x48))
    expect(m.name).toBe('tomato')
    expect(m.deltaE).toBeGreaterThan(0)
    expect(m.deltaE).toBeLessThan(1)
  })

  it('never answers with transparent', () => {
    expect(nearestCss(rgb255(0, 0, 0)).name).toBe('black')
  })
})

describe('Tailwind palettes', () => {
  it('22 families × 11 shades in v3 and v4', () => {
    expect(TAILWIND_SHADES).toHaveLength(11)
    expect(Object.keys(TAILWIND_V3)).toHaveLength(22)
    expect(Object.keys(TAILWIND_V4).sort()).toEqual(Object.keys(TAILWIND_V3).sort())
    for (const v of Object.values(TAILWIND_V3)) expect(v.split(' ')).toHaveLength(11)
    for (const v of Object.values(TAILWIND_V4)) expect(v.split(',')).toHaveLength(11)
  })

  it('looks up a shade by name', () => {
    expect(formatColor(tailwindColor('orange-500', '3')!, 'hex')).toBe('#f97316')
    expect(tailwindColor('orange-500', '4')).not.toBeNull()
    expect(tailwindColor('orange-550', '3')).toBeNull()
    expect(tailwindColor('Orange-500', '3')).not.toBeNull()
  })

  it('README example: #7c3aed is violet-600 (ΔE 0.0) in v3', () => {
    expect(nearestTailwind(rgb255(0x7c, 0x3a, 0xed), '3')).toMatchObject({
      name: 'violet-600',
      deltaE: 0,
    })
  })

  it('v4 finds the nearest OKLCH shade', () => {
    const m = nearestTailwind(rgb255(0xf9, 0x73, 0x16), '4')
    expect(m.name).toBe('orange-500')
    expect(m.deltaE).toBeLessThan(3)
  })
})

describe('theme tokens', () => {
  const values: Record<string, string> = {
    '--color-accent': ' #7c3aed ',
    '--color-text': 'rgb(240 240 240)',
    '--color-surface': 'color-mix(in srgb, red, blue)',
    '--color-danger': '',
  }
  const tokens = themeTokens((name) => values[name] ?? '')

  it('reads the --color-* tokens and keeps only parseable values', () => {
    expect(THEME_TOKENS).toContain('--color-accent')
    expect(tokens.map((x) => x.name)).toEqual(['--color-text', '--color-accent'])
    expect(tokens[1].value).toBe('#7c3aed')
  })

  it('names the closest token', () => {
    expect(closestToken(rgb255(0x7d, 0x3a, 0xec), tokens)).toMatchObject({
      name: '--color-accent',
    })
    expect(closestToken(rgb255(0, 0, 0), [])).toBeNull()
  })
})
