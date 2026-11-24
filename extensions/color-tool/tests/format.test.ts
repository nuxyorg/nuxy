import { describe, it, expect } from 'vitest'
import { FORMAT_IDS, formatColor, num, PARSEABLE_FORMATS } from '../utils/format.ts'
import { fromOklch } from '../utils/convert.ts'
import { rgb255 } from './helpers.ts'

const ORANGE = rgb255(255, 136, 0)
const RED = rgb255(255, 0, 0)

describe('formatColor', () => {
  it.each([
    ['hex', '#ff8800'],
    ['rgb', 'rgb(255 136 0)'],
    ['hsl', 'hsl(32 100% 50%)'],
    ['hwb', 'hwb(32 0% 0%)'],
    ['android', '0xFFFF8800'],
    ['swift', 'UIColor(red: 1.000, green: 0.533, blue: 0.000, alpha: 1.000)'],
    ['flutter', 'Color(0xFFFF8800)'],
  ] as const)('#ff8800 as %s', (id, text) => expect(formatColor(ORANGE, id)).toBe(text))

  it.each([
    ['oklch', 'oklch(0.628 0.2577 29.23)'],
    ['oklab', 'oklab(0.628 0.2249 0.1258)'],
    ['p3', 'color(display-p3 0.9175 0.2003 0.1386)'],
  ] as const)('red as %s', (id, text) => expect(formatColor(RED, id)).toBe(text))

  it('Lab and LCH have two decimals', () => {
    expect(formatColor(RED, 'lab')).toMatch(/^lab\(54\.29 80\.8\d? 69\.\d\d?\)$/)
    expect(formatColor(RED, 'lch')).toMatch(/^lch\(54\.29 106\.8\d? 40\.\d\d?\)$/)
  })

  it('alpha is shown only below 1', () => {
    const half = rgb255(255, 136, 0, 0.5)
    expect(formatColor(half, 'hex')).toBe('#ff880080')
    expect(formatColor(half, 'rgb')).toBe('rgb(255 136 0 / 0.5)')
    expect(formatColor(half, 'oklch')).toMatch(/ \/ 0\.5\)$/)
    expect(formatColor(half, 'android')).toBe('0x80FF8800')
    expect(formatColor(half, 'flutter')).toBe('Color(0x80FF8800)')
  })

  it('hex case follows the setting', () => {
    expect(formatColor(ORANGE, 'hex', { hexCase: 'upper' })).toBe('#FF8800')
    expect(formatColor(ORANGE, 'hex', { hexCase: 'lower' })).toBe('#ff8800')
  })

  it('sRGB formats are gamut mapped; OKLCH, OKLab, Lab, LCH and P3 are not', () => {
    const wide = fromOklch(0.7, 0.35, 150)
    expect(formatColor(wide, 'hex')).toMatch(/^#[0-9a-f]{6}$/)
    expect(formatColor(wide, 'rgb')).toMatch(/^rgb\(\d+ \d+ \d+\)$/)
    expect(formatColor(wide, 'oklch')).toBe('oklch(0.7 0.35 150)')
  })

  it('every format has an id, and Swift / Flutter are not parsed back', () => {
    expect(FORMAT_IDS).toHaveLength(12)
    expect(PARSEABLE_FORMATS).not.toContain('swift')
    expect(PARSEABLE_FORMATS).not.toContain('flutter')
  })

  it('num trims trailing zeros and negative zero', () => {
    expect(num(1.5, 3)).toBe('1.5')
    expect(num(-0.00001, 3)).toBe('0')
    expect(num(2, 2)).toBe('2')
  })
})
