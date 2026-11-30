import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createFollowScroll, targetScrollTop } from '../utils/lyrics-scroll.ts'

describe('targetScrollTop', () => {
  it('anchors the line near 45% of the viewport', () => {
    expect(targetScrollTop(200, 20, 400, 0.45)).toBe(200 + 10 - 400 * 0.45)
  })
})

describe('createFollowScroll', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('starts in follow mode and leaves on manual scroll', () => {
    const s = createFollowScroll()
    expect(s.mode).toBe('follow')
    s.noteManualScroll(1000)
    expect(s.mode).toBe('manual')
    vi.setSystemTime(1000 + 4000)
    expect(s.tick(5000)).toBe('follow')
    expect(s.mode).toBe('follow')
  })

  it('resumes follow on resume()', () => {
    const s = createFollowScroll()
    s.noteManualScroll(0)
    expect(s.mode).toBe('manual')
    s.resume()
    expect(s.mode).toBe('follow')
  })
})
