import { describe, it, expect, vi } from 'vitest'
import { DeeplinkTracker } from '../deeplink-tracker.ts'

async function flush() {
  for (let i = 0; i < 5; i++) await Promise.resolve()
}

describe('DeeplinkTracker', () => {
  it('applies a path once and skips repeats of the same path', () => {
    const apply = vi.fn(() => true)
    const tracker = new DeeplinkTracker(() => ({ apply }))
    tracker.sync('add?url=a')
    tracker.sync('add?url=a')
    expect(apply).toHaveBeenCalledTimes(1)
  })

  it('applies a new path that arrives while the tool stays mounted', () => {
    const apply = vi.fn(() => true)
    const tracker = new DeeplinkTracker(() => ({ apply }))
    tracker.sync('add?url=a')
    tracker.sync('add?url=b')
    expect(apply.mock.calls).toEqual([['add?url=a'], ['add?url=b']])
  })

  it('forgets the path when it is cleared so the same link can be applied again', () => {
    const apply = vi.fn(() => true)
    const forget = vi.fn()
    const tracker = new DeeplinkTracker(() => ({ apply, forget }))
    tracker.sync('add?url=a')
    tracker.sync('')
    tracker.sync(null)
    expect(forget).toHaveBeenCalledTimes(1)
    tracker.sync('add?url=a')
    expect(apply).toHaveBeenCalledTimes(2)
  })

  it('retries until apply reports success (sync and async)', async () => {
    let ready = false
    const apply = vi.fn(async () => ready)
    const tracker = new DeeplinkTracker(() => ({ apply }))
    tracker.sync('x')
    await flush()
    tracker.sync('x')
    await flush()
    expect(apply).toHaveBeenCalledTimes(2)
    ready = true
    tracker.sync('x')
    await flush()
    tracker.sync('x')
    expect(apply).toHaveBeenCalledTimes(3)
  })

  it('does nothing without a target (tool not connected yet)', () => {
    const tracker = new DeeplinkTracker(() => null)
    expect(() => tracker.sync('x')).not.toThrow()
  })

  it('reset() drops the remembered path without calling forget', () => {
    const apply = vi.fn(() => true)
    const forget = vi.fn()
    const tracker = new DeeplinkTracker(() => ({ apply, forget }))
    tracker.sync('x')
    tracker.reset()
    tracker.sync('x')
    expect(apply).toHaveBeenCalledTimes(2)
    expect(forget).not.toHaveBeenCalled()
  })
})
