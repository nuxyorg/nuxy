import { afterEach, describe, it, expect, vi } from 'vitest'
import {
  canScrollOverflow,
  detailScrollStep,
  detailScrollTargetForTest,
  smoothScrollDetailBy,
  stopDetailScroll,
} from '../utils/detail-scroll.ts'

afterEach(() => {
  stopDetailScroll()
  vi.unstubAllGlobals()
})

describe('detailScrollStep', () => {
  it('pages almost a full viewport', () => {
    expect(detailScrollStep(400, 'page')).toBe(376)
    expect(detailScrollStep(40, 'page')).toBe(48)
  })

  it('lines are a quarter of the viewport (min 32)', () => {
    expect(detailScrollStep(400, 'line')).toBe(100)
    expect(detailScrollStep(80, 'line')).toBe(32)
  })
})

describe('canScrollOverflow', () => {
  it('needs more than one pixel of overflow', () => {
    expect(canScrollOverflow({ scrollHeight: 400, clientHeight: 400 })).toBe(false)
    expect(canScrollOverflow({ scrollHeight: 401, clientHeight: 400 })).toBe(false)
    expect(canScrollOverflow({ scrollHeight: 402, clientHeight: 400 })).toBe(true)
  })
})

describe('smoothScrollDetailBy', () => {
  function scroller(scrollTop = 0) {
    return {
      scrollHeight: 800,
      clientHeight: 400,
      scrollTop,
    } as HTMLElement
  }

  it('chases a target with one rAF loop; repeats extend the target', () => {
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      frames.push(cb)
      return frames.length
    })
    vi.stubGlobal('cancelAnimationFrame', () => {
      frames.length = 0
    })

    const el = scroller(0)
    smoothScrollDetailBy(el, 100)
    expect(detailScrollTargetForTest()).toBe(100)
    expect(frames).toHaveLength(1)

    // Hold ↓: another step extends the target without a second loop.
    smoothScrollDetailBy(el, 100)
    expect(detailScrollTargetForTest()).toBe(200)
    expect(frames).toHaveLength(1)

    frames[0]!(16)
    expect(el.scrollTop).toBeGreaterThan(0)
    expect(el.scrollTop).toBeLessThan(200)
  })

  it('clamps to the scroll range', () => {
    vi.stubGlobal('requestAnimationFrame', () => 1)
    vi.stubGlobal('cancelAnimationFrame', () => {})
    const el = scroller(350)
    smoothScrollDetailBy(el, 200)
    expect(detailScrollTargetForTest()).toBe(400) // max = 800 - 400
  })
})
