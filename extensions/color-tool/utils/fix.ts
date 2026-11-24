import type { Color } from '../types.ts'
import { fromOklch, toGamut, toOklch } from './convert.ts'
import { contrastRatio } from './contrast.ts'
import { formatColor } from './format.ts'
import { hexToColor } from './names.ts'

/** Lightness step of the search, in OKLCH L (0…1). */
export const FIX_STEP = 0.001

export const WCAG_TARGET = { aa: 4.5, aaa: 7 } as const

export interface Fix {
  color: Color
  ratio: number
  /** Lightness change in OKLCH L; 0 when the color already passes. */
  deltaL: number
}

/** The color as copied: gamut mapped and rounded to hex. */
function asCopied(c: Color): Color {
  return hexToColor(formatColor(c, 'hex'))
}

/**
 * The nearest color that reaches `target` against `bg`, changing only OKLCH lightness
 * (hue and chroma kept, then gamut mapped). Measured on the copied hex, so the copy passes.
 */
export function fixContrast(fg: Color, bg: Color, target: number): Fix | null {
  const [l0, c, h] = toOklch(fg)
  const at = (l: number) => asCopied(toGamut(fromOklch(l, c, h, fg.alpha)))
  const self = asCopied(fg)
  const own = contrastRatio(self, bg)
  if (own >= target) return { color: self, ratio: own, deltaL: 0 }
  const steps = Math.ceil(1 / FIX_STEP)
  for (let k = 1; k <= steps; k++) {
    const d = k * FIX_STEP
    let found: Fix | null = null
    for (const l of [l0 - d, l0 + d]) {
      if (l < 0 || l > 1) continue
      const color = at(l)
      const ratio = contrastRatio(color, bg)
      if (ratio >= target && (!found || ratio > found.ratio))
        found = { color, ratio, deltaL: l - l0 }
    }
    if (found) return found
  }
  return null
}
