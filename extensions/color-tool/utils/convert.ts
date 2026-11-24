// cspell:words Ottosson Björn
import type { Color } from '../types.ts'

type Vec3 = [number, number, number]
type Mat3 = [Vec3, Vec3, Vec3]

const mul = (m: Mat3, v: Vec3): Vec3 => [
  m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
  m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
  m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
]

const matMul = (a: Mat3, b: Mat3): Mat3 =>
  [0, 1, 2].map((i) =>
    [0, 1, 2].map((j) => a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j])
  ) as Mat3

function invert(m: Mat3): Mat3 {
  const [[a, b, c], [d, e, f], [g, h, i]] = m
  const A = e * i - f * h
  const B = -(d * i - f * g)
  const C = d * h - e * g
  const det = a * A + b * B + c * C
  return [
    [A / det, -(b * i - c * h) / det, (b * f - c * e) / det],
    [B / det, (a * i - c * g) / det, -(a * f - c * d) / det],
    [C / det, -(a * h - b * g) / det, (a * e - b * d) / det],
  ]
}

const whiteOf = (x: number, y: number): Vec3 => [x / y, 1, (1 - x - y) / y]
export const D65 = whiteOf(0.3127, 0.329)
export const D50 = whiteOf(0.3457, 0.3585)

/** RGB → XYZ matrix from primaries' chromaticities and the white point (as CSS Color 4 derives them). */
function rgbToXyzMatrix(prim: [number, number][], white: Vec3): Mat3 {
  const cols = prim.map(([x, y]) => whiteOf(x, y))
  const P: Mat3 = [
    [cols[0][0], cols[1][0], cols[2][0]],
    [cols[0][1], cols[1][1], cols[2][1]],
    [cols[0][2], cols[1][2], cols[2][2]],
  ]
  const s = mul(invert(P), white)
  return P.map((row) => row.map((v, j) => v * s[j])) as Mat3
}

const SRGB_TO_XYZ = rgbToXyzMatrix(
  [
    [0.64, 0.33],
    [0.3, 0.6],
    [0.15, 0.06],
  ],
  D65
)
const XYZ_TO_SRGB = invert(SRGB_TO_XYZ)
const P3_TO_XYZ = rgbToXyzMatrix(
  [
    [0.68, 0.32],
    [0.265, 0.69],
    [0.15, 0.06],
  ],
  D65
)
const XYZ_TO_P3 = invert(P3_TO_XYZ)

/** Bradford chromatic adaptation. */
const BRADFORD: Mat3 = [
  [0.8951, 0.2664, -0.1614],
  [-0.7502, 1.7135, 0.0367],
  [0.0389, -0.0685, 1.0296],
]
function adapt(from: Vec3, to: Vec3): Mat3 {
  const s = mul(BRADFORD, from)
  const d = mul(BRADFORD, to)
  const scale: Mat3 = [
    [d[0] / s[0], 0, 0],
    [0, d[1] / s[1], 0],
    [0, 0, d[2] / s[2]],
  ]
  return matMul(invert(BRADFORD), matMul(scale, BRADFORD))
}
const D65_TO_D50 = adapt(D65, D50)
const D50_TO_D65 = invert(D65_TO_D50)

/** sRGB transfer, extended to negative values (sign-preserving, as CSS does). */
export function srgbToLinear(v: number): number {
  const a = Math.abs(v)
  const out = a <= 0.04045 ? a / 12.92 : ((a + 0.055) / 1.055) ** 2.4
  return v < 0 ? -out : out
}

export function linearToSrgb(v: number): number {
  const a = Math.abs(v)
  const out = a <= 0.0031308 ? a * 12.92 : 1.055 * a ** (1 / 2.4) - 0.055
  return v < 0 ? -out : out
}

const linear = (c: Color): Vec3 => [srgbToLinear(c.r), srgbToLinear(c.g), srgbToLinear(c.b)]
const fromLinear = (v: Vec3, alpha: number): Color => ({
  r: linearToSrgb(v[0]),
  g: linearToSrgb(v[1]),
  b: linearToSrgb(v[2]),
  alpha,
})

export const toLinear = linear
export const fromLinearRgb = (r: number, g: number, b: number, alpha = 1): Color =>
  fromLinear([r, g, b], alpha)

export const toXyz65 = (c: Color): Vec3 => mul(SRGB_TO_XYZ, linear(c))
export const fromXyz65 = (x: number, y: number, z: number, alpha = 1): Color =>
  fromLinear(mul(XYZ_TO_SRGB, [x, y, z]), alpha)
export const toXyz50 = (c: Color): Vec3 => mul(D65_TO_D50, toXyz65(c))
export const fromXyz50 = (x: number, y: number, z: number, alpha = 1): Color =>
  fromXyz65(...mul(D50_TO_D65, [x, y, z]), alpha)

export function toP3(c: Color): Vec3 {
  const l = mul(XYZ_TO_P3, toXyz65(c))
  return [linearToSrgb(l[0]), linearToSrgb(l[1]), linearToSrgb(l[2])]
}
export function fromP3(r: number, g: number, b: number, alpha = 1): Color {
  return fromXyz65(...mul(P3_TO_XYZ, [srgbToLinear(r), srgbToLinear(g), srgbToLinear(b)]), alpha)
}

// ── OKLab (Björn Ottosson) ────────────────────────────────────────────────────

const LIN_TO_LMS: Mat3 = [
  [0.4122214708, 0.5363325363, 0.0514459929],
  [0.2119034982, 0.6806995451, 0.1073969566],
  [0.0883024619, 0.2817188376, 0.6299787005],
]
const LMS_TO_OKLAB: Mat3 = [
  [0.2104542553, 0.793617785, -0.0040720468],
  [1.9779984951, -2.428592205, 0.4505937099],
  [0.0259040371, 0.7827717662, -0.808675766],
]
// Exact inverses, so sRGB → OKLab → sRGB round trips to float precision.
const LMS_TO_LIN = invert(LIN_TO_LMS)
const OKLAB_TO_LMS = invert(LMS_TO_OKLAB)

export function toOklab(c: Color): Vec3 {
  const lms = mul(LIN_TO_LMS, linear(c)).map(Math.cbrt) as Vec3
  return mul(LMS_TO_OKLAB, lms)
}

export function fromOklab(L: number, a: number, b: number, alpha = 1): Color {
  const lms = mul(OKLAB_TO_LMS, [L, a, b]).map((v) => v ** 3) as Vec3
  return fromLinear(mul(LMS_TO_LIN, lms), alpha)
}

/** Below this chroma the hue is meaningless and reported as 0. */
const ACHROMATIC = 1e-6

function toPolar(l: number, a: number, b: number, eps: number): Vec3 {
  const c = Math.hypot(a, b)
  if (c < eps) return [l, c, 0]
  const h = (Math.atan2(b, a) * 180) / Math.PI
  return [l, c, h < 0 ? h + 360 : h]
}

function fromPolar(c: number, h: number): [number, number] {
  const rad = (h * Math.PI) / 180
  return [c * Math.cos(rad), c * Math.sin(rad)]
}

export const toOklch = (c: Color): Vec3 => toPolar(...toOklab(c), ACHROMATIC * 100)
export const fromOklch = (L: number, C: number, H: number, alpha = 1): Color =>
  fromOklab(L, ...fromPolar(Math.max(0, C), H), alpha)

// ── CIE Lab / LCH (D50) ───────────────────────────────────────────────────────

const EPS = 216 / 24389
const KAPPA = 24389 / 27

export function toLab(c: Color): Vec3 {
  const xyz = toXyz50(c)
  const f = xyz.map((v, i) => {
    const r = v / D50[i]
    return r > EPS ? Math.cbrt(r) : (KAPPA * r + 16) / 116
  })
  return [116 * f[1] - 16, 500 * (f[0] - f[1]), 200 * (f[1] - f[2])]
}

export function fromLab(L: number, a: number, b: number, alpha = 1): Color {
  const fy = (L + 16) / 116
  const fx = a / 500 + fy
  const fz = fy - b / 200
  const x = fx ** 3 > EPS ? fx ** 3 : (116 * fx - 16) / KAPPA
  const y = L > KAPPA * EPS ? fy ** 3 : L / KAPPA
  const z = fz ** 3 > EPS ? fz ** 3 : (116 * fz - 16) / KAPPA
  return fromXyz50(x * D50[0], y * D50[1], z * D50[2], alpha)
}

export const toLch = (c: Color): Vec3 => toPolar(...toLab(c), 0.0015)
export const fromLch = (L: number, C: number, H: number, alpha = 1): Color =>
  fromLab(L, ...fromPolar(Math.max(0, C), H), alpha)

// ── HSL / HWB ─────────────────────────────────────────────────────────────────

/** [hue°, saturation %, lightness %] */
export function toHsl(c: Color): Vec3 {
  const { r, g, b } = c
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  const d = max - min
  if (d < 1e-12) return [0, 0, l * 100]
  const s = l === 0 || l === 1 ? 0 : (max - l) / Math.min(l, 1 - l)
  let h: number
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0)
  else if (max === g) h = (b - r) / d + 2
  else h = (r - g) / d + 4
  return [h * 60, s * 100, l * 100]
}

export function fromHsl(h: number, s: number, l: number, alpha = 1): Color {
  const hue = (((h % 360) + 360) % 360) / 30
  const sat = s / 100
  const lig = l / 100
  const a = sat * Math.min(lig, 1 - lig)
  const f = (n: number) => {
    const k = (n + hue) % 12
    return lig - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))
  }
  return { r: f(0), g: f(8), b: f(4), alpha }
}

/** [hue°, whiteness %, blackness %] */
export function toHwb(c: Color): Vec3 {
  const [h] = toHsl(c)
  return [h, Math.min(c.r, c.g, c.b) * 100, (1 - Math.max(c.r, c.g, c.b)) * 100]
}

export function fromHwb(h: number, w: number, bl: number, alpha = 1): Color {
  const white = w / 100
  const black = bl / 100
  if (white + black >= 1) {
    const gray = white / (white + black)
    return { r: gray, g: gray, b: gray, alpha }
  }
  const base = fromHsl(h, 100, 50)
  const f = (v: number) => v * (1 - white - black) + white
  return { r: f(base.r), g: f(base.g), b: f(base.b), alpha }
}

// ── Gamut ─────────────────────────────────────────────────────────────────────

const GAMUT_EPS = 1e-6

export function inGamut(c: Color): boolean {
  return [c.r, c.g, c.b].every((v) => v >= -GAMUT_EPS && v <= 1 + GAMUT_EPS)
}

export function clip(c: Color): Color {
  const k = (v: number) => Math.min(1, Math.max(0, v))
  return { r: k(c.r), g: k(c.g), b: k(c.b), alpha: c.alpha }
}

export function deltaEOK(x: Color, y: Color): number {
  const a = toOklab(x)
  const b = toOklab(y)
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}

const JND = 0.02
const MAP_EPS = 0.0001

/** CSS Color 4 gamut mapping: reduce OKLCH chroma until the clipped color is within a JND. */
export function toGamut(c: Color): Color {
  if (inGamut(c)) return c
  const [l, ch, h] = toOklch(c)
  if (l >= 1) return { r: 1, g: 1, b: 1, alpha: c.alpha }
  if (l <= 0) return { r: 0, g: 0, b: 0, alpha: c.alpha }
  let current = fromOklch(l, ch, h, c.alpha)
  let clipped = clip(current)
  if (deltaEOK(clipped, current) < JND) return clipped
  let min = 0
  let max = ch
  let minInGamut = true
  while (max - min > MAP_EPS) {
    const chroma = (min + max) / 2
    current = fromOklch(l, chroma, h, c.alpha)
    if (minInGamut && inGamut(current)) {
      min = chroma
      continue
    }
    clipped = clip(current)
    const e = deltaEOK(clipped, current)
    if (e < JND) {
      if (JND - e < MAP_EPS) return clipped
      minInGamut = false
      min = chroma
    } else {
      max = chroma
    }
  }
  return clip(current)
}

/**
 * The most chroma OKLCH (`l`, `h`) can have inside sRGB, up to `c`: the hue stays exact
 * (unlike `toGamut`, whose final clip may shift it). Used for palettes.
 */
export function fitChroma(l: number, c: number, h: number, alpha = 1): Color {
  if (l >= 1) return { r: 1, g: 1, b: 1, alpha }
  if (l <= 0) return { r: 0, g: 0, b: 0, alpha }
  const full = fromOklch(l, c, h, alpha)
  if (inGamut(full)) return clip(full)
  let lo = 0
  let hi = c
  while (hi - lo > MAP_EPS / 10) {
    const mid = (lo + hi) / 2
    if (inGamut(fromOklch(l, mid, h, alpha))) lo = mid
    else hi = mid
  }
  return clip(fromOklch(l, lo, h, alpha))
}

/** Gamut-mapped 0…255 channels. */
export function toRgb255(c: Color): Vec3 {
  const m = clip(toGamut(c))
  return [Math.round(m.r * 255), Math.round(m.g * 255), Math.round(m.b * 255)]
}
