import { describe, it, expect } from 'vitest'
import { buildRows, SECTION_ORDER, type RowContext } from '../utils/rows.ts'
import { parseQuery } from '../utils/parse.ts'
import { DEFAULT_SETTINGS } from '../utils/settings.ts'
import { formatColor } from '../utils/format.ts'
import { contrastRatio } from '../utils/contrast.ts'
import type { ColorSettings } from '../types.ts'
import { rgb255, t } from './helpers.ts'

function ctx(over: Partial<RowContext> = {}, settings: Partial<ColorSettings> = {}): RowContext {
  return {
    t,
    settings: { ...DEFAULT_SETTINGS, ...settings },
    recents: [],
    favourites: [],
    image: null,
    tokens: [],
    ...over,
  }
}
const rows = (q: string, c = ctx()) => buildRows(parseQuery(q, c.settings), c)
const row = (q: string, key: string, c = ctx()) => {
  const r = rows(q, c).find((x) => x.key === key)
  if (!r) throw new Error(`no row ${key}`)
  return r
}

describe('buildRows: one color', () => {
  it('sections in order: formats, names, contrast, palette, harmony, export, vision', () => {
    const sections = [...new Set(rows('#7c3aed').map((r) => r.section))]
    expect(sections).toEqual([
      'formats',
      'names',
      'contrast',
      'palette',
      'harmony',
      'export',
      'vision',
    ])
    for (const s of sections) expect(SECTION_ORDER).toContain(s)
  })

  it('every format row copies its own notation', () => {
    expect(row('#7c3aed', 'format:hex').value).toBe('#7c3aed')
    expect(row('#7c3aed', 'format:oklch').value).toBe('oklch(0.5413 0.2466 293.01)')
    expect(row('#7c3aed', 'format:android').value).toBe('0xFF7C3AED')
    expect(row('#7c3aed', 'format:hex', ctx({}, { hexCase: 'upper' })).value).toBe('#7C3AED')
  })

  it('a color outside sRGB says so on the sRGB rows and on Display P3', () => {
    expect(row('oklch(0.7 0.35 150)', 'format:hex').meta).toBe(t('format.mapped'))
    expect(row('oklch(0.7 0.35 150)', 'format:p3').meta).toBe(t('format.outOfSrgb'))
    expect(row('#7c3aed', 'format:hex').meta).toBeUndefined()
  })

  it('names: nearest CSS and Tailwind with ΔE', () => {
    expect(row('#7c3aed', 'name:tailwind', ctx({}, { tailwindVersion: '3' }))).toMatchObject({
      value: 'violet-600',
      meta: '≈ violet-600 (ΔE 0.0)',
    })
    expect(row('#ff6347', 'name:css').value).toBe('tomato')
  })

  it('README example 2: #9ca3af on white fails AA and offers a fix that passes', () => {
    const onWhite = row('#9ca3af', 'contrast:white')
    expect(onWhite.value).toBe('2.53 : 1')
    expect(onWhite.tone).toBe('error')
    expect(onWhite.meta).toMatch(/APCA Lc/)
    const fix = row('#9ca3af', 'fix:white:aa')
    expect(fix.use).toBe(true)
    expect(contrastRatio(fix.color!, rgb255(255, 255, 255))).toBeGreaterThanOrEqual(4.5)
    expect(fix.value).toBe(formatColor(fix.color!, 'hex'))
  })

  it('a color passing AA but not AAA offers an AAA fix', () => {
    const keys = rows('#6b7280').map((r) => r.key)
    expect(keys).toContain('fix:white:aaa')
    expect(keys).not.toContain('fix:white:aa')
  })

  it('palette: 11 shades with the input on one of them, then harmonies and exports', () => {
    const shades = rows('#7c3aed').filter((r) => r.section === 'palette')
    expect(shades).toHaveLength(11)
    expect(shades.find((r) => r.key === 'shade:600')).toMatchObject({
      value: '#7c3aed',
      meta: t('palette.current'),
    })
    expect(rows('#7c3aed').filter((r) => r.section === 'harmony')).toHaveLength(7)
    expect(row('#7c3aed', 'export:css').value).toContain('--brand-600: #7c3aed;')
    expect(row('#7c3aed', 'export:tailwind').value).toContain('@theme {')
  })

  it('color rows copy in the default format', () => {
    expect(row('#7c3aed', 'shade:600', ctx({}, { defaultFormat: 'rgb' })).value).toBe(
      'rgb(124 58 237)'
    )
  })

  it('vision rows and theme tokens', () => {
    expect(
      rows('#7c3aed')
        .filter((r) => r.section === 'vision')
        .map((r) => r.key)
    ).toEqual(['cvd:protanopia', 'cvd:deuteranopia', 'cvd:tritanopia', 'cvd:achromatopsia'])
    const tokens = [{ name: '--color-accent', value: '#7d3aec', color: rgb255(0x7d, 0x3a, 0xec) }]
    const theme = rows('#7c3aed', ctx({ tokens })).filter((r) => r.section === 'theme')
    expect(theme.map((r) => r.key)).toEqual(['theme:closest', 'theme:--color-accent'])
    expect(theme[0].value).toBe('--color-accent')
  })
})

describe('buildRows: a pair', () => {
  it('contrast between the two first, a fix against the background, and a gradient', () => {
    const list = rows('#9ca3af on #ffffff')
    const contrast = list.filter((r) => r.section === 'contrast').map((r) => r.key)
    expect(contrast[0]).toBe('contrast:pair')
    expect(contrast).toContain('fix:pair:aa')
    expect(contrast).not.toContain('fix:white:aa')
    expect(row('#9ca3af on #ffffff', 'gradient').value).toBe(
      'linear-gradient(in oklch, #9ca3af, #ffffff)'
    )
  })
})

describe('buildRows: empty and invalid', () => {
  it('the empty query lists the image palette, favourites, then recents', () => {
    const c = ctx({
      image: [{ hex: '#ff8800', share: 0.5 }],
      favourites: ['#7c3aed'],
      recents: ['#00ff00', '#7c3aed'],
    })
    expect(rows('', c).map((r) => r.key)).toEqual([
      'image:0',
      'favourite:#7c3aed',
      'recent:#00ff00',
      'recent:#7c3aed',
    ])
    expect(row('', 'image:0', c).meta).toBe('50%')
    expect(row('', 'recent:#00ff00', c).use).toBe(true)
  })

  it('nothing for the empty query without history, or for an invalid query', () => {
    expect(rows('')).toEqual([])
    expect(rows('not a color')).toEqual([])
  })
})
