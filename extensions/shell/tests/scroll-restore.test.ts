import { describe, it, expect, vi, beforeEach } from 'vitest'
import { captureScrollAnchor, holdScroll, resolveAnchorTop } from '../utils/scroll-restore.ts'

class FakeEl {
  private _scrollTop = 0
  scrollHeight: number
  clientHeight: number
  top = 100
  /** Active row position in content coordinates (null: no selected row). */
  activeTop: number | null
  private listeners: Record<string, Array<() => void>> = {}
  addEventListener = vi.fn((type: string, fn: () => void) => {
    ;(this.listeners[type] ??= []).push(fn)
  })
  removeEventListener = vi.fn()

  constructor(opts: { scrollHeight?: number; clientHeight?: number; rowY?: number | null }) {
    this.scrollHeight = opts.scrollHeight ?? 1000
    this.clientHeight = opts.clientHeight ?? 400
    this.activeTop = opts.rowY ?? null
  }
  get scrollTop(): number {
    return this._scrollTop
  }
  set scrollTop(v: number) {
    const max = Math.max(0, this.scrollHeight - this.clientHeight)
    this._scrollTop = Math.max(0, Math.min(v, max))
  }
  getBoundingClientRect() {
    return { top: this.top }
  }
  querySelector() {
    const rowY = this.activeTop
    if (rowY === null) return null
    return { getBoundingClientRect: () => ({ top: this.top + rowY - this._scrollTop }) }
  }
  fire(type: string) {
    for (const fn of this.listeners[type] ?? []) fn()
  }
}

function makeEl(opts: { scrollHeight?: number; clientHeight?: number; rowY?: number | null } = {}) {
  return new FakeEl(opts)
}
const asEl = (el: FakeEl) => el as unknown as HTMLElement

describe('captureScrollAnchor / resolveAnchorTop', () => {
  it('pins to the bottom when the list was scrolled to the end', () => {
    const el = makeEl({ rowY: 900 })
    el.scrollTop = 600
    const anchor = captureScrollAnchor(asEl(el), 1)!
    // Content above grew (a provider zone opened): still the very bottom.
    el.scrollHeight = 1200
    expect(resolveAnchorTop(asEl(el), anchor, 1)).toBe(800)
  })

  it('keeps the selected row at the same spot in the viewport', () => {
    const el = makeEl({ rowY: 500 })
    el.scrollTop = 300 // row shows 200px below the panel top
    const anchor = captureScrollAnchor(asEl(el), 1)!
    el.activeTop = 650 // 150px of content appeared above it
    el.scrollTop = 0
    expect(resolveAnchorTop(asEl(el), anchor, 1)).toBe(450)
  })

  it('falls back to the raw scrollTop without a selected row', () => {
    const el = makeEl({ rowY: null })
    el.scrollTop = 250
    const anchor = captureScrollAnchor(asEl(el), 1)!
    el.scrollTop = 0
    expect(resolveAnchorTop(asEl(el), anchor, 1)).toBe(250)
  })

  it('reports nothing to restore at the top', () => {
    const el = makeEl({ rowY: 50 })
    expect(captureScrollAnchor(asEl(el), 1)).toBeNull()
  })
})

describe('holdScroll', () => {
  let frames: Array<() => void>
  let now: number
  const raf = (cb: () => void) => {
    frames.push(cb)
    return frames.length
  }
  const tick = (n = 1) => {
    for (let i = 0; i < n; i++) {
      now += 16
      const pending = frames
      frames = []
      for (const cb of pending) cb()
    }
  }

  beforeEach(() => {
    frames = []
    now = 0
  })

  it('re-applies the target every frame while the viewport springs back', () => {
    const el = makeEl({ scrollHeight: 1000, clientHeight: 700 })
    const hold = holdScroll(
      () => asEl(el),
      () => 600,
      { raf, now: () => now }
    )
    tick()
    expect(el.scrollTop).toBe(300) // clamped: viewport still tool-tall
    el.clientHeight = 400
    tick()
    expect(el.scrollTop).toBe(600)
    hold.finish()
    tick(40)
    expect(frames).toHaveLength(0)
  })

  it('keeps holding while the content is still growing after finish', () => {
    const el = makeEl({ scrollHeight: 800, clientHeight: 400 })
    const hold = holdScroll(
      () => asEl(el),
      (e) => e.scrollHeight,
      { raf, now: () => now }
    )
    hold.finish()
    tick(5)
    el.scrollHeight = 1000 // provider zone opening late
    tick()
    expect(el.scrollTop).toBe(600)
    expect(frames).toHaveLength(1)
  })

  it('gives up after maxMs even if the content never settles', () => {
    const el = makeEl()
    const hold = holdScroll(
      () => asEl(el),
      () => 100,
      { raf, now: () => now, maxMs: 200 }
    )
    hold.finish()
    for (let i = 0; i < 30; i++) {
      el.scrollHeight += 1
      tick()
    }
    expect(frames).toHaveLength(0)
  })

  it('waits for the panel to mount', () => {
    let el: FakeEl | null = null
    holdScroll(
      () => (el ? asEl(el) : null),
      () => 300,
      { raf, now: () => now }
    )
    tick()
    el = makeEl()
    tick()
    expect(el.scrollTop).toBe(300)
  })

  it('stops when shouldStop reports a user move', () => {
    const el = makeEl()
    let moved = false
    holdScroll(
      () => asEl(el),
      () => 80,
      { raf, now: () => now, shouldStop: () => moved }
    )
    tick()
    moved = true
    el.scrollTop = 10
    tick()
    expect(el.scrollTop).toBe(10)
  })

  it('stops on a manual wheel scroll', () => {
    const el = makeEl()
    holdScroll(
      () => asEl(el),
      () => 80,
      { raf, now: () => now }
    )
    tick()
    el.fire('wheel')
    el.scrollTop = 30
    tick()
    expect(el.scrollTop).toBe(30)
  })

  it('cancel stops immediately', () => {
    const el = makeEl()
    const hold = holdScroll(
      () => asEl(el),
      () => 80,
      { raf, now: () => now }
    )
    hold.cancel()
    tick()
    expect(el.scrollTop).toBe(0)
  })
})
