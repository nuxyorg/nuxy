import { describe, it, expect, vi } from 'vitest'
import { createThrottle } from '../utils/throttle.ts'

describe('createThrottle', () => {
  it('coalesces a burst into one call after the window', () => {
    vi.useFakeTimers()
    const fn = vi.fn()
    const t = createThrottle(100, fn)
    t.push(1)
    t.push(2)
    t.push(3)
    expect(fn).not.toHaveBeenCalled()
    vi.advanceTimersByTime(100)
    expect(fn).toHaveBeenCalledOnce()
    expect(fn).toHaveBeenCalledWith(3)
    vi.useRealTimers()
  })

  it('flush sends immediately and cancel drops the pending value', () => {
    vi.useFakeTimers()
    const fn = vi.fn()
    const t = createThrottle(100, fn)
    t.push(1)
    t.flush()
    expect(fn).toHaveBeenCalledWith(1)
    t.push(2)
    t.cancel()
    vi.advanceTimersByTime(100)
    expect(fn).toHaveBeenCalledOnce()
    vi.useRealTimers()
  })
})
