import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { overlayThumb } from '../utils/overlay-scrollbar.ts'

describe('overlayThumb', () => {
  it('is hidden when the content fits', () => {
    expect(overlayThumb({ scrollTop: 0, scrollHeight: 300, clientHeight: 300 }).visible).toBe(false)
    // Sub-pixel rounding (zoom) is not an overflow.
    expect(overlayThumb({ scrollTop: 0, scrollHeight: 300.6, clientHeight: 300 }).visible).toBe(
      false
    )
  })

  it('sizes the thumb by the visible share of the content', () => {
    const t = overlayThumb({ scrollTop: 0, scrollHeight: 800, clientHeight: 400 }, 0)
    expect(t.visible).toBe(true)
    expect(t.size).toBe(200)
    expect(t.offset).toBe(0)
  })

  it('moves the thumb from the top of the track to its bottom', () => {
    const end = overlayThumb({ scrollTop: 400, scrollHeight: 800, clientHeight: 400 }, 0)
    expect(end.offset + end.size).toBe(400)
    const mid = overlayThumb({ scrollTop: 200, scrollHeight: 800, clientHeight: 400 }, 0)
    expect(mid.offset).toBe(100)
  })

  it('keeps the thumb inside the inset track', () => {
    const top = overlayThumb({ scrollTop: 0, scrollHeight: 800, clientHeight: 400 }, 4)
    expect(top.offset).toBe(4)
    expect(top.size).toBe(196) // (400 - 2*4) / 2
    const end = overlayThumb({ scrollTop: 400, scrollHeight: 800, clientHeight: 400 }, 4)
    expect(end.offset + end.size).toBe(396)
  })

  it('never shrinks the thumb below a grabbable minimum', () => {
    const t = overlayThumb({ scrollTop: 0, scrollHeight: 100000, clientHeight: 400 }, 0)
    expect(t.size).toBe(24)
  })

  it('clamps overscroll (elastic or stale scrollTop) to the track', () => {
    const t = overlayThumb({ scrollTop: 9999, scrollHeight: 800, clientHeight: 400 }, 0)
    expect(t.offset + t.size).toBe(400)
    const n = overlayThumb({ scrollTop: -50, scrollHeight: 800, clientHeight: 400 }, 0)
    expect(n.offset).toBe(0)
  })
})

describe('main screen results panel scrollbar', () => {
  const source = readFileSync(fileURLToPath(new URL('../frontend.ts', import.meta.url)), 'utf8')
  const rule = (selector: string) => {
    const start = source.indexOf(`${selector} {`)
    expect(start).toBeGreaterThan(-1)
    return source.slice(start, source.indexOf('}', start))
  }

  it('hides the native scrollbar and reserves no gutter, so items never shift', () => {
    const panel = rule('.nuxy-shell-results-panel')
    expect(panel).toMatch(/scrollbar-width:\s*none/)
    expect(panel).not.toMatch(/scrollbar-gutter/)
  })

  it('draws an overlay thumb that does not take clicks', () => {
    const thumb = rule('.nuxy-shell-results-thumb')
    expect(thumb).toMatch(/position:\s*absolute/)
    expect(thumb).toMatch(/pointer-events:\s*none/)
  })
})
