// @vitest-environment happy-dom

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  computeInlineScrollTarget,
  smoothScrollInlineIntoView,
  resetInlineScrollStateForTest,
} from './scroll-inline.ts'

/** A 300px-wide strip scrolled to 0, holding 10 items 60px wide (600px content). */
const view = { viewLeft: 0, viewRight: 300, scrollLeft: 0, max: 300 }

describe('computeInlineScrollTarget', () => {
  it('does not scroll while the item plus one item of look-ahead fits', () => {
    // Item 2 (120–180) + 60px ahead = 240 ≤ 300.
    expect(computeInlineScrollTarget({ ...view, elLeft: 120, elRight: 180, bias: 'right' })).toBe(0)
  })

  it('scrolls early so the next item is already visible (rightward)', () => {
    // Item 4 (240–300) + 60px ahead = 360 → scroll 60.
    expect(computeInlineScrollTarget({ ...view, elLeft: 240, elRight: 300, bias: 'right' })).toBe(
      60
    )
  })

  it('keeps look-ahead on the left when moving left', () => {
    // Scrolled to 200: item at view x=30–90, 60px look-ahead needs x=-30 → scroll 30 left.
    expect(
      computeInlineScrollTarget({
        ...view,
        scrollLeft: 200,
        elLeft: 30,
        elRight: 90,
        bias: 'left',
      })
    ).toBe(170)
  })

  it('never scrolls against the direction of travel', () => {
    // Moving right onto an item that is partly off the left edge: no backwards jump.
    expect(
      computeInlineScrollTarget({
        ...view,
        scrollLeft: 100,
        elLeft: -20,
        elRight: 40,
        bias: 'right',
      })
    ).toBe(100)
  })

  it('clamps flush to the ends of the strip', () => {
    expect(
      computeInlineScrollTarget({
        ...view,
        scrollLeft: 280,
        elLeft: 240,
        elRight: 300,
        bias: 'right',
      })
    ).toBe(300)
    expect(
      computeInlineScrollTarget({ ...view, scrollLeft: 20, elLeft: 20, elRight: 80, bias: 'left' })
    ).toBe(0)
  })

  it('without a bias scrolls minimally to reveal the item', () => {
    expect(computeInlineScrollTarget({ ...view, elLeft: 350, elRight: 410 })).toBe(110)
    expect(computeInlineScrollTarget({ ...view, elLeft: 100, elRight: 160 })).toBe(0)
  })

  it('honours an explicit look-ahead padding', () => {
    expect(
      computeInlineScrollTarget({
        ...view,
        elLeft: 120,
        elRight: 180,
        bias: 'right',
        padding: 150,
      })
    ).toBe(30)
  })
})

function setupStrip(itemLeft: number) {
  const strip = document.createElement('div')
  const item = document.createElement('div')
  strip.appendChild(item)
  document.body.appendChild(strip)
  Object.defineProperty(strip, 'scrollWidth', { configurable: true, value: 600 })
  Object.defineProperty(strip, 'clientWidth', { configurable: true, value: 300 })
  const rect = (left: number, width: number) =>
    ({
      left,
      right: left + width,
      width,
      top: 0,
      bottom: 60,
      height: 60,
      x: left,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect
  vi.spyOn(strip, 'getBoundingClientRect').mockReturnValue(rect(0, 300))
  vi.spyOn(item, 'getBoundingClientRect').mockReturnValue(rect(itemLeft, 60))
  return { strip, item }
}

describe('smoothScrollInlineIntoView', () => {
  let frames: FrameRequestCallback[]
  let now: number

  beforeEach(() => {
    document.body.replaceChildren()
    document.documentElement.setAttribute('data-animations', 'full')
    frames = []
    now = 0
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      frames.push(cb)
      return frames.length
    })
  })

  afterEach(() => {
    resetInlineScrollStateForTest()
    vi.restoreAllMocks()
  })

  const flush = (max = 200) => {
    for (let i = 0; i < max && frames.length; i++) {
      now += 16
      frames.shift()!(now)
    }
  }

  it('glides scrollLeft towards the look-ahead target', () => {
    const { strip, item } = setupStrip(240)
    smoothScrollInlineIntoView(item, strip, { bias: 'right' })
    frames.shift()!((now += 16))
    expect(strip.scrollLeft).toBeGreaterThan(0)
    expect(strip.scrollLeft).toBeLessThan(60)
    flush()
    expect(strip.scrollLeft).toBe(60)
  })

  it('jumps when animations are reduced', () => {
    document.documentElement.setAttribute('data-animations', 'reduced')
    const { strip, item } = setupStrip(240)
    smoothScrollInlineIntoView(item, strip, { bias: 'right' })
    expect(strip.scrollLeft).toBe(60)
    expect(frames).toHaveLength(0)
  })

  it('jumps when instant is set', () => {
    const { strip, item } = setupStrip(240)
    smoothScrollInlineIntoView(item, strip, { bias: 'right', instant: true })
    expect(strip.scrollLeft).toBe(60)
  })

  it('hands control back when the user scrolls mid-animation', () => {
    const { strip, item } = setupStrip(240)
    smoothScrollInlineIntoView(item, strip, { bias: 'right' })
    frames.shift()!((now += 16))
    strip.scrollLeft = 5 // wheel
    flush()
    expect(strip.scrollLeft).toBe(5)
  })
})
