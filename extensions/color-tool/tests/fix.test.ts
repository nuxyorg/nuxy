import { describe, it, expect } from 'vitest'
import { fixContrast, FIX_STEP } from '../utils/fix.ts'
import { contrastRatio } from '../utils/contrast.ts'
import { fromOklch, toGamut, toOklch } from '../utils/convert.ts'
import { formatColor } from '../utils/format.ts'
import { parseColor } from '../utils/parse.ts'
import type { Color } from '../types.ts'
import { randomColors, rgb255 } from './helpers.ts'

const WHITE = rgb255(255, 255, 255)

/** The hex color the user copies, as the fix sees it. */
const asHex = (c: Color) => parseColor(formatColor(c, 'hex'))!

/** The candidate at OKLCH lightness `l`, as `fixContrast` builds it. */
function candidate(fg: Color, l: number): Color {
  const [, c, h] = toOklch(fg)
  return asHex(toGamut(fromOklch(l, c, h, fg.alpha)))
}

describe('fixContrast', () => {
  it('README example: #9ca3af on white → a darker gray that passes AA', () => {
    const fg = rgb255(0x9c, 0xa3, 0xaf)
    const fix = fixContrast(fg, WHITE, 4.5)!
    expect(fix).not.toBeNull()
    expect(fix.ratio).toBeGreaterThanOrEqual(4.5)
    expect(fix.ratio).toBeLessThan(4.7)
    expect(fix.deltaL).toBeLessThan(0)
    // Hue and chroma are kept (within the hex rounding).
    const [, c0, h0] = toOklch(fg)
    const [, c1, h1] = toOklch(fix.color)
    expect(Math.abs(c1 - c0)).toBeLessThan(0.005)
    expect(Math.abs(h1 - h0)).toBeLessThan(5)
  })

  it('returns the color itself (ΔL 0) when it already passes', () => {
    const fix = fixContrast(rgb255(0, 0, 0), WHITE, 7)!
    expect(fix.deltaL).toBe(0)
    expect(formatColor(fix.color, 'hex')).toBe('#000000')
  })

  it('returns null when no lightness passes', () => {
    expect(fixContrast(rgb255(120, 120, 120), rgb255(119, 119, 119), 21)).toBeNull()
  })

  it('property: over random pairs the fix passes and is the closest passing lightness', () => {
    const colors = randomColors(80, 99)
    let fixed = 0
    for (let i = 0; i + 1 < colors.length; i += 2) {
      const [fg, bg] = [colors[i], colors[i + 1]]
      for (const target of [4.5, 7]) {
        const fix = fixContrast(fg, bg, target)
        if (!fix) continue
        fixed++
        // Passes, measured on the copied hex.
        expect(contrastRatio(asHex(fix.color), bg)).toBeGreaterThanOrEqual(target)
        // No smaller lightness change passes, in either direction.
        const l0 = toOklch(fg)[0]
        const dist = Math.abs(fix.deltaL)
        for (let d = FIX_STEP; d < dist - 1e-9; d += FIX_STEP) {
          for (const l of [l0 - d, l0 + d]) {
            if (l < 0 || l > 1) continue
            expect(contrastRatio(candidate(fg, l), bg)).toBeLessThan(target)
          }
        }
      }
    }
    expect(fixed).toBeGreaterThan(20)
  })
})
