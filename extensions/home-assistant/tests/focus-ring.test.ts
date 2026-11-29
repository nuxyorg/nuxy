/** @vitest-environment happy-dom */
import { describe, it, expect } from 'vitest'
import {
  GAUGE_THUMB_RING_MIN,
  RING_GAP,
  RING_WIDTH,
  focusTarget,
  minSquare,
  ringPose,
  ringStyle,
} from '../utils/focus-ring.ts'

const card = { left: 100, top: 50, right: 900, bottom: 600 }
const pad = RING_GAP + RING_WIDTH

describe('ringPose', () => {
  it('surrounds the target with a gap, relative to the card padding box', () => {
    const pose = ringPose(
      card,
      { left: 300, top: 200, right: 340, bottom: 224 },
      { left: 1, top: 1 },
      0
    )
    expect(pose).toEqual({
      x: 300 - 100 - 1 - pad,
      y: 200 - 50 - 1 - pad,
      width: 40 + pad * 2,
      height: 24 + pad * 2,
      radius: 0,
    })
  })

  it('keeps a circular radius for the gauge thumb ring', () => {
    const pose = ringPose(
      card,
      { left: 300, top: 200, right: 322, bottom: 222 },
      { left: 0, top: 0 },
      11
    )
    // Radius grows with RING_WIDTH pad so the circle still matches the padded box.
    expect(pose.radius).toBe(11 + pad)
    expect(pose.width).toBe(22 + pad * 2)
    expect(pose.height).toBe(22 + pad * 2)
    expect(pose.radius).toBe(pose.width / 2)
  })

  it('converts zoomed client rects back to CSS px under document zoom', () => {
    // At 150% zoom a 40×24 CSS-px chip measures 60×36 and offsets are scaled too.
    const pose = ringPose(
      card,
      {
        left: 100 + 1.5 * 201,
        top: 50 + 1.5 * 151,
        right: 100 + 1.5 * 241,
        bottom: 50 + 1.5 * 175,
      },
      { left: 1, top: 1 },
      0,
      1.5
    )
    expect(pose).toEqual({
      x: 200 - pad,
      y: 150 - pad,
      width: 40 + pad * 2,
      height: 24 + pad * 2,
      radius: 0,
    })
  })

  it('renders as transform + size + radius', () => {
    expect(ringStyle({ x: 10, y: 20, width: 30, height: 40, radius: 6 })).toEqual({
      transform: 'translate(10px, 20px)',
      width: '30px',
      height: '40px',
      borderRadius: '6px',
    })
  })
})

describe('minSquare / focusTarget', () => {
  it('grows a small thumb rect into a square the ring can hug', () => {
    expect(minSquare({ left: 100, top: 200, right: 112, bottom: 212 }, 24)).toEqual({
      left: 94,
      top: 194,
      right: 118,
      bottom: 218,
    })
    expect(GAUGE_THUMB_RING_MIN).toBeGreaterThanOrEqual(20)
  })

  it('for the temperature control, hugs the thumb with a circular ring', () => {
    const host = document.createElement('div')
    host.dataset.navId = 'temp'
    const gauge = document.createElement('nuxy-gauge') as HTMLElement & {
      getThumbClientRect: () => DOMRect
    }
    gauge.getThumbClientRect = () =>
      ({ left: 150, top: 80, right: 162, bottom: 92, width: 12, height: 12 }) as DOMRect
    host.append(gauge)

    const rect = minSquare({ left: 150, top: 80, right: 162, bottom: 92 }, GAUGE_THUMB_RING_MIN)
    expect(focusTarget(host)).toEqual({
      rect,
      radius: (rect.right - rect.left) / 2,
    })
  })

  it('hugs a round control (border-radius 50%) with a circular ring', () => {
    const btn = document.createElement('button')
    btn.style.borderRadius = '50%'
    document.body.append(btn)
    Object.defineProperty(btn, 'getBoundingClientRect', {
      value: () => ({ left: 10, top: 20, right: 38, bottom: 48, width: 28, height: 28 }),
    })
    expect(focusTarget(btn)).toEqual({
      rect: { left: 10, top: 20, right: 38, bottom: 48 },
      radius: 14,
    })
    btn.remove()
  })

  it('covers the own border of a bordered control and follows its corner radius', () => {
    const btn = document.createElement('button')
    btn.style.border = '1px solid red'
    btn.style.borderRadius = '4px'
    document.body.append(btn)
    Object.defineProperty(btn, 'getBoundingClientRect', {
      value: () => ({ left: 10, top: 20, right: 50, bottom: 44, width: 40, height: 24 }),
    })
    // Inset by the 1px border so the ring sits on it (one edge, no double line / gap);
    // the ring's inner radius matches the border's inner curve.
    expect(focusTarget(btn)).toEqual({
      rect: { left: 11, top: 21, right: 49, bottom: 43 },
      radius: 3,
    })
    btn.remove()
  })

  it('falls back to a square ring for other controls', () => {
    const btn = document.createElement('button')
    Object.defineProperty(btn, 'getBoundingClientRect', {
      value: () => ({ left: 10, top: 20, right: 50, bottom: 44, width: 40, height: 24 }),
    })
    expect(focusTarget(btn)).toEqual({
      rect: { left: 10, top: 20, right: 50, bottom: 44 },
      radius: 0,
    })
  })
})
