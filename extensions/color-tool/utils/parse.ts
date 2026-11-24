import type { Color, ColorQuery, TailwindVersion } from '../types.ts'
import {
  fromHsl,
  fromHwb,
  fromLab,
  fromLch,
  fromLinearRgb,
  fromOklab,
  fromOklch,
  fromP3,
  fromXyz50,
  fromXyz65,
} from './convert.ts'
import { cssColor, hexToColor, tailwindColor } from './names.ts'

export interface ParseOptions {
  tailwindVersion?: TailwindVersion
}

/** A parsed function argument. `none` is `{ kind: 'none' }`. */
type Token =
  | { kind: 'number'; value: number }
  | { kind: 'percent'; value: number }
  | { kind: 'angle'; value: number }
  | { kind: 'none' }

const NUMBER = '[+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:e[+-]?\\d+)?'
const TOKEN = new RegExp(`^(${NUMBER})(%|deg|rad|grad|turn)?$`, 'i')
const ANGLE: Record<string, number> = { deg: 1, rad: 180 / Math.PI, grad: 0.9, turn: 360 }

function token(text: string): Token | null {
  if (/^none$/i.test(text)) return { kind: 'none' }
  const m = TOKEN.exec(text)
  if (!m) return null
  const value = Number(m[1])
  if (!Number.isFinite(value)) return null
  const unit = m[2]?.toLowerCase()
  if (!unit) return { kind: 'number', value }
  if (unit === '%') return { kind: 'percent', value }
  return { kind: 'angle', value: value * ANGLE[unit] }
}

/** Channel value: a number as is, a percentage scaled so 100% = `full`. */
function channel(t: Token, full: number): number | null {
  if (t.kind === 'none') return 0
  if (t.kind === 'number') return t.value
  if (t.kind === 'percent') return (t.value / 100) * full
  return null
}

function hue(t: Token): number | null {
  if (t.kind === 'none') return 0
  if (t.kind === 'number' || t.kind === 'angle') return t.value
  return null
}

function alphaOf(t: Token | undefined): number | null {
  if (!t) return 1
  const v = channel(t, 1)
  return v === null ? null : Math.min(1, Math.max(0, v))
}

/** Arguments: three channels and an optional alpha, legacy (commas) or modern (spaces, `/`). */
function args(body: string, legacy: boolean): { ch: Token[]; alpha?: Token } | null {
  const text = body.trim()
  let parts: string[]
  let alphaText: string | undefined
  if (text.includes(',')) {
    if (!legacy || text.includes('/')) return null
    parts = text.split(',').map((p) => p.trim())
    if (parts.some((p) => !p || /\s/.test(p))) return null
    if (parts.length === 4) alphaText = parts.pop()
  } else {
    const [main, alpha, ...rest] = text.split('/')
    if (rest.length) return null
    parts = main.trim().split(/\s+/).filter(Boolean)
    if (alpha !== undefined) {
      alphaText = alpha.trim()
      if (!alphaText || /\s/.test(alphaText)) return null
    }
  }
  if (parts.length !== 3) return null
  const ch = parts.map(token)
  if (ch.some((t) => t === null)) return null
  let alpha: Token | undefined
  if (alphaText !== undefined) {
    const t = token(alphaText)
    if (!t || t.kind === 'angle') return null
    alpha = t
  }
  return { ch: ch as Token[], alpha }
}

type Builder = (ch: Token[], alpha: number) => Color | null

function all(values: Array<number | null>): values is number[] {
  return values.every((v) => v !== null)
}

const FUNCTIONS: Record<string, { legacy: boolean; build: Builder }> = {
  rgb: {
    legacy: true,
    build: (ch, a) => {
      const v = ch.map((t) => (t.kind === 'angle' ? null : channel(t, 255)))
      return all(v) ? { r: v[0] / 255, g: v[1] / 255, b: v[2] / 255, alpha: a } : null
    },
  },
  hsl: {
    legacy: true,
    build: (ch, a) => {
      const v = [hue(ch[0]), channel(ch[1], 100), channel(ch[2], 100)]
      return all(v) && ch[1].kind !== 'angle' && ch[2].kind !== 'angle'
        ? fromHsl(v[0], v[1], v[2], a)
        : null
    },
  },
  hwb: {
    legacy: false,
    build: (ch, a) => {
      const v = [hue(ch[0]), channel(ch[1], 100), channel(ch[2], 100)]
      return all(v) && ch[1].kind !== 'angle' && ch[2].kind !== 'angle'
        ? fromHwb(v[0], v[1], v[2], a)
        : null
    },
  },
  lab: {
    legacy: false,
    build: (ch, a) => {
      const v = [channel(ch[0], 100), channel(ch[1], 125), channel(ch[2], 125)]
      return all(v) && ch.every((t) => t.kind !== 'angle') ? fromLab(v[0], v[1], v[2], a) : null
    },
  },
  lch: {
    legacy: false,
    build: (ch, a) => {
      const v = [channel(ch[0], 100), channel(ch[1], 150), hue(ch[2])]
      return all(v) && ch[0].kind !== 'angle' && ch[1].kind !== 'angle'
        ? fromLch(v[0], v[1], v[2], a)
        : null
    },
  },
  oklab: {
    legacy: false,
    build: (ch, a) => {
      const v = [channel(ch[0], 1), channel(ch[1], 0.4), channel(ch[2], 0.4)]
      return all(v) && ch.every((t) => t.kind !== 'angle') ? fromOklab(v[0], v[1], v[2], a) : null
    },
  },
  oklch: {
    legacy: false,
    build: (ch, a) => {
      const v = [channel(ch[0], 1), channel(ch[1], 0.4), hue(ch[2])]
      return all(v) && ch[0].kind !== 'angle' && ch[1].kind !== 'angle'
        ? fromOklch(v[0], v[1], v[2], a)
        : null
    },
  },
}
FUNCTIONS.rgba = FUNCTIONS.rgb
FUNCTIONS.hsla = FUNCTIONS.hsl

const SPACES: Record<string, (r: number, g: number, b: number, a: number) => Color> = {
  srgb: (r, g, b, alpha) => ({ r, g, b, alpha }),
  'srgb-linear': fromLinearRgb,
  'display-p3': fromP3,
  xyz: fromXyz65,
  'xyz-d65': fromXyz65,
  'xyz-d50': fromXyz50,
}

function parseFunction(text: string): Color | null {
  const m = /^([a-z]+)\((.*)\)$/is.exec(text)
  if (!m) return null
  const name = m[1].toLowerCase()
  if (name === 'color') {
    const inner = /^\s*([a-z0-9-]+)\s+(.*)$/is.exec(m[2])
    const space = inner ? SPACES[inner[1].toLowerCase()] : undefined
    if (!inner || !space) return null
    const parsed = args(inner[2], false)
    if (!parsed) return null
    const v = parsed.ch.map((t) => (t.kind === 'angle' ? null : channel(t, 1)))
    const a = alphaOf(parsed.alpha)
    return all(v) && a !== null ? space(v[0], v[1], v[2], a) : null
  }
  const fn = FUNCTIONS[name]
  if (!fn) return null
  const parsed = args(m[2], fn.legacy)
  if (!parsed) return null
  const a = alphaOf(parsed.alpha)
  return a === null ? null : fn.build(parsed.ch, a)
}

const HEX = /^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i

function parseHex(text: string): Color | null {
  const m = HEX.exec(text)
  if (!m) return null
  let h = m[1]
  // Bare hex needs 6 or 8 digits and a letter: `f80` is too ambiguous, `16746496` is a number.
  if (!text.startsWith('#') && (h.length < 6 || !/[a-f]/i.test(h))) return null
  if (h.length <= 4) h = [...h].map((c) => c + c).join('')
  return hexToColor(h)
}

function parseInteger(text: string): Color | null {
  let n: number
  let hasAlpha: boolean
  const hex = /^0x([0-9a-f]{1,8})$/i.exec(text)
  if (hex) {
    n = parseInt(hex[1], 16)
    hasAlpha = hex[1].length > 6
  } else if (/^\d{1,10}$/.test(text)) {
    n = Number(text)
    hasAlpha = n > 0xffffff
  } else {
    return null
  }
  if (n > 0xffffffff) return null
  const byte = (shift: number) => Math.floor(n / 2 ** shift) % 256
  return {
    r: byte(16) / 255,
    g: byte(8) / 255,
    b: byte(0) / 255,
    alpha: hasAlpha ? byte(24) / 255 : 1,
  }
}

function parseTriple(text: string): Color | null {
  const m = /^(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})$/.exec(text)
  if (!m) return null
  const v = m.slice(1, 4).map(Number)
  if (v.some((x) => x > 255)) return null
  return { r: v[0] / 255, g: v[1] / 255, b: v[2] / 255, alpha: 1 }
}

/** Any notation of one color (see README "Input"), or null. */
export function parseColor(input: string, opts: ParseOptions = {}): Color | null {
  const text = input.trim()
  if (!text) return null
  return (
    parseHex(text) ??
    parseFunction(text) ??
    cssColor(text) ??
    tailwindColor(text, opts.tailwindVersion ?? '4') ??
    parseInteger(text) ??
    parseTriple(text)
  )
}

const PAIR = /^(.+?)\s+on\s+(.+)$/i

export function splitPair(input: string): [string, string] | null {
  const m = PAIR.exec(input.trim())
  return m ? [m[1].trim(), m[2].trim()] : null
}

export function parseQuery(input: string, opts: ParseOptions = {}): ColorQuery {
  const text = input.trim()
  if (!text) return { kind: 'empty' }
  const one = parseColor(text, opts)
  if (one) return { kind: 'color', color: one }
  const pair = splitPair(text)
  if (pair) {
    const fg = parseColor(pair[0], opts)
    const bg = parseColor(pair[1], opts)
    if (fg && bg) return { kind: 'pair', fg, bg }
  }
  return { kind: 'invalid' }
}

const FUNCTION_NAME = /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i
const TAILWIND_NAME = /^[a-z]+-\d{2,3}$/i

/** One side of an omnibar answer: a notation nobody types by accident. */
function confidentOne(text: string): boolean {
  if (text.startsWith('#') || FUNCTION_NAME.test(text) || /^0x[0-9a-f]{8}$/i.test(text)) {
    return parseColor(text) !== null
  }
  return TAILWIND_NAME.test(text) && parseColor(text) !== null
}

/** Whether the omnibar should answer: unambiguous notations only, never words or bare numbers. */
export function isConfident(input: string): boolean {
  const text = input.trim()
  if (confidentOne(text)) return true
  const pair = splitPair(text)
  if (!pair) return false
  return (
    (confidentOne(pair[0]) || confidentOne(pair[1])) &&
    parseColor(pair[0]) !== null &&
    parseColor(pair[1]) !== null
  )
}
