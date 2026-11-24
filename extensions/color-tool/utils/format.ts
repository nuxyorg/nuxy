import type { Color, FormatId, FormatOptions } from '../types.ts'
import { toGamut, toHsl, toHwb, toLab, toLch, toOklab, toOklch, toP3, toRgb255 } from './convert.ts'

export const FORMAT_IDS: FormatId[] = [
  'hex',
  'rgb',
  'hsl',
  'hwb',
  'oklch',
  'oklab',
  'lab',
  'lch',
  'p3',
  'android',
  'swift',
  'flutter',
]

/** Formats the parser reads back (round trips are tested between every pair). */
export const PARSEABLE_FORMATS: FormatId[] = FORMAT_IDS.filter(
  (f) => f !== 'swift' && f !== 'flutter'
)

/** Formats that only hold sRGB: an out-of-gamut color is mapped first. */
export const SRGB_FORMATS: FormatId[] = ['hex', 'rgb', 'hsl', 'hwb', 'android', 'swift', 'flutter']

/** `x` rounded to `decimals`, without trailing zeros or a negative zero. */
export function num(x: number, decimals: number): string {
  const s = x.toFixed(decimals)
  const trimmed = s.includes('.') ? s.replace(/\.?0+$/, '') : s
  return trimmed === '-0' ? '0' : trimmed
}

const byte = (v: number) => v.toString(16).padStart(2, '0')
const alphaByte = (a: number) => Math.round(Math.min(1, Math.max(0, a)) * 255)
const alphaPart = (a: number) => (a < 1 ? ` / ${num(Math.max(0, a), 3)}` : '')

function hex(c: Color, opts: FormatOptions): string {
  const [r, g, b] = toRgb255(c)
  const a = c.alpha < 1 ? byte(alphaByte(c.alpha)) : ''
  const out = `#${byte(r)}${byte(g)}${byte(b)}${a}`
  return opts.hexCase === 'upper' ? out.toUpperCase() : out
}

function argb(c: Color): string {
  const [r, g, b] = toRgb255(c)
  return [alphaByte(c.alpha), r, g, b].map(byte).join('').toUpperCase()
}

export function formatColor(
  c: Color,
  id: FormatId,
  opts: FormatOptions = { hexCase: 'lower' }
): string {
  const a = alphaPart(c.alpha)
  switch (id) {
    case 'hex':
      return hex(c, opts)
    case 'rgb': {
      const [r, g, b] = toRgb255(c)
      return `rgb(${r} ${g} ${b}${a})`
    }
    case 'hsl': {
      const [h, s, l] = toHsl(toGamut(c))
      return `hsl(${num(h, 2)} ${num(s, 2)}% ${num(l, 2)}%${a})`
    }
    case 'hwb': {
      const [h, w, b] = toHwb(toGamut(c))
      return `hwb(${num(h, 2)} ${num(w, 2)}% ${num(b, 2)}%${a})`
    }
    case 'oklch': {
      const [l, ch, h] = toOklch(c)
      return `oklch(${num(l, 4)} ${num(ch, 4)} ${num(ch < 0.00005 ? 0 : h, 2)}${a})`
    }
    case 'oklab': {
      const [l, x, y] = toOklab(c)
      return `oklab(${num(l, 4)} ${num(x, 4)} ${num(y, 4)}${a})`
    }
    case 'lab': {
      const [l, x, y] = toLab(c)
      return `lab(${num(l, 2)} ${num(x, 2)} ${num(y, 2)}${a})`
    }
    case 'lch': {
      const [l, ch, h] = toLch(c)
      return `lch(${num(l, 2)} ${num(ch, 2)} ${num(ch < 0.005 ? 0 : h, 2)}${a})`
    }
    case 'p3': {
      const [r, g, b] = toP3(c)
      return `color(display-p3 ${num(r, 4)} ${num(g, 4)} ${num(b, 4)}${a})`
    }
    case 'android':
      return `0x${argb(c)}`
    case 'flutter':
      return `Color(0x${argb(c)})`
    case 'swift': {
      const m = toGamut(c)
      const f = (v: number) => Math.min(1, Math.max(0, v)).toFixed(3)
      return `UIColor(red: ${f(m.r)}, green: ${f(m.g)}, blue: ${f(m.b)}, alpha: ${f(c.alpha)})`
    }
  }
}
