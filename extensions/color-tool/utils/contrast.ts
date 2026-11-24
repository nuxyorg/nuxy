// cspell:words Rco SAPC CLMP THRS
import type { Color } from '../types.ts'
import { clip, srgbToLinear, toGamut } from './convert.ts'

/** The displayed color: gamut mapped, alpha blended over `bg`. */
export function composite(fg: Color, bg: Color): Color {
  const f = clip(toGamut(fg))
  const b = clip(toGamut(bg))
  const a = Math.min(1, Math.max(0, fg.alpha))
  return {
    r: f.r * a + b.r * (1 - a),
    g: f.g * a + b.g * (1 - a),
    b: f.b * a + b.b * (1 - a),
    alpha: 1,
  }
}

/** WCAG 2.x relative luminance. */
export function luminance(c: Color): number {
  const m = clip(toGamut(c))
  return 0.2126 * srgbToLinear(m.r) + 0.7152 * srgbToLinear(m.g) + 0.0722 * srgbToLinear(m.b)
}

/** WCAG 2.2 contrast ratio (1…21); a translucent foreground is blended over the background. */
export function contrastRatio(fg: Color, bg: Color): number {
  const solidBg = { ...clip(toGamut(bg)), alpha: 1 }
  const a = luminance(composite(fg, solidBg))
  const b = luminance(solidBg)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

export interface WcagLevels {
  aaNormal: boolean
  aaLarge: boolean
  aaaNormal: boolean
  aaaLarge: boolean
}

export function wcagLevels(ratio: number): WcagLevels {
  return {
    aaNormal: ratio >= 4.5,
    aaLarge: ratio >= 3,
    aaaNormal: ratio >= 7,
    aaaLarge: ratio >= 4.5,
  }
}

/** `4.49 : 1`: truncated, so a failing ratio never reads as passing. */
export function ratioText(ratio: number): string {
  const t = Math.floor(ratio * 100 + 1e-9) / 100
  return `${String(Number(t.toFixed(2)))} : 1`
}

// APCA 0.0.98G-4g constants.
const MAIN_TRC = 2.4
const R_CO = 0.2126729
const G_CO = 0.7151522
const B_CO = 0.072175
const NORM_BG = 0.56
const NORM_TXT = 0.57
const REV_TXT = 0.62
const REV_BG = 0.65
const BLK_THRS = 0.022
const BLK_CLMP = 1.414
const SCALE = 1.14
const LO_OFFSET = 0.027
const DELTA_Y_MIN = 0.0005
const LO_CLIP = 0.1

function apcaY(c: Color): number {
  const m = clip(toGamut(c))
  const y = R_CO * m.r ** MAIN_TRC + G_CO * m.g ** MAIN_TRC + B_CO * m.b ** MAIN_TRC
  return y > BLK_THRS ? y : y + (BLK_THRS - y) ** BLK_CLMP
}

/** APCA lightness contrast Lc (positive: dark text on light, negative: light on dark). */
export function apca(text: Color, bg: Color): number {
  const solidBg = { ...clip(toGamut(bg)), alpha: 1 }
  const txtY = apcaY(composite(text, solidBg))
  const bgY = apcaY(solidBg)
  if (Math.abs(bgY - txtY) < DELTA_Y_MIN) return 0
  if (bgY > txtY) {
    const sapc = (bgY ** NORM_BG - txtY ** NORM_TXT) * SCALE
    return sapc < LO_CLIP ? 0 : (sapc - LO_OFFSET) * 100
  }
  const sapc = (bgY ** REV_BG - txtY ** REV_TXT) * SCALE
  return sapc > -LO_CLIP ? 0 : (sapc + LO_OFFSET) * 100
}
