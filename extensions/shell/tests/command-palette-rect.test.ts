import { describe, it, expect } from 'vitest'
import { computeCommandPaletteRect } from '../utils/command-palette-rect.ts'

const base = { x: 100, y: 50, viewportHeight: 1000 }

describe('computeCommandPaletteRect', () => {
  it('uses the full 350px width anchored bottom-right when the window is wide enough', () => {
    const r = computeCommandPaletteRect({ ...base, winWidth: 600, winHeight: 500 })
    expect(r.width).toBe(350)
    expect(r.left).toBe(100 + 600 - 350 - 8)
    expect(r.bottom).toBe(1000 - (50 + 500) + 8)
    expect(r.maxHeight).toBe(500 - 16)
  })

  it('shrinks to fit inside a window narrower than the palette', () => {
    const r = computeCommandPaletteRect({ ...base, winWidth: 300, winHeight: 500 })
    expect(r.width).toBe(300 - 16)
    expect(r.left).toBe(100 + 8)
    expect(r.left + r.width).toBe(100 + 300 - 8)
  })

  it('never starts left of the window, even at the exact palette width', () => {
    const r = computeCommandPaletteRect({ ...base, winWidth: 352, winHeight: 500 })
    expect(r.left).toBeGreaterThanOrEqual(100 + 8)
    expect(r.left + r.width).toBeLessThanOrEqual(100 + 352 - 8)
  })

  it('caps the height so a short window does not let the palette poke out the top', () => {
    const r = computeCommandPaletteRect({ ...base, winWidth: 600, winHeight: 200 })
    expect(r.maxHeight).toBe(200 - 16)
  })

  it('never returns negative sizes for a degenerate window', () => {
    const r = computeCommandPaletteRect({ ...base, winWidth: 0, winHeight: 0 })
    expect(r.width).toBeGreaterThanOrEqual(0)
    expect(r.maxHeight).toBeGreaterThanOrEqual(0)
  })

  it('sits above the status bar when given the footer height', () => {
    const r = computeCommandPaletteRect({
      ...base,
      winWidth: 600,
      winHeight: 500,
      footerHeight: 32,
    })
    expect(r.bottom).toBe(1000 - (50 + 500) + 32 + 8)
    expect(r.maxHeight).toBe(500 - 32 - 16)
  })

  it('treats a missing footer height as 0', () => {
    const a = computeCommandPaletteRect({ ...base, winWidth: 600, winHeight: 500 })
    const b = computeCommandPaletteRect({ ...base, winWidth: 600, winHeight: 500, footerHeight: 0 })
    expect(a).toEqual(b)
  })
})
