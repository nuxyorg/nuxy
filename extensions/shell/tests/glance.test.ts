import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { collectGlance, GLANCE_TIMEOUT_MS } from '../utils/glance.ts'
import type { Provider } from '../types.ts'

const provider = (id: string, glance = true): Provider =>
  ({
    id,
    manifest: { id, name: id, providerGlance: glance },
  }) as unknown as Provider

const ok = (items: unknown[]) => ({ success: true, data: { items } })

describe('collectGlance', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('only asks providers that declare providerGlance, with glance:true', async () => {
    const invoke = vi.fn().mockResolvedValue(ok([{ id: 'x', title: '14:32' }]))
    const result = await collectGlance([provider('clock'), provider('calc', false)], invoke)
    expect(invoke).toHaveBeenCalledTimes(1)
    expect(invoke).toHaveBeenCalledWith('clock', 'eval', { text: '', glance: true })
    expect(result).toEqual([{ id: 'x', title: '14:32', providerId: 'clock' }])
  })

  it('takes at most one item per provider and keeps provider order', async () => {
    const invoke = vi.fn(async (id: string) =>
      id === 'clock'
        ? ok([
            { id: 'c1', title: '14:32' },
            { id: 'c2', title: 'ignored' },
          ])
        : ok([{ id: 'w1', title: '18°' }])
    )
    const result = await collectGlance([provider('clock'), provider('weather')], invoke)
    expect(result.map((r) => r.title)).toEqual(['14:32', '18°'])
  })

  it('skips providers that fail, return nothing, or return untitled items', async () => {
    const invoke = vi.fn(async (id: string) => {
      if (id === 'a') throw new Error('boom')
      if (id === 'b') return { success: false }
      if (id === 'c') return ok([{ id: 'c1', title: '' }])
      return ok([{ id: 'd1', title: 'D' }])
    })
    const result = await collectGlance(
      [provider('a'), provider('b'), provider('c'), provider('d')],
      invoke
    )
    expect(result.map((r) => r.providerId)).toEqual(['d'])
  })

  it(`skips a provider slower than ${GLANCE_TIMEOUT_MS} ms`, async () => {
    const invoke = vi.fn((id: string) =>
      id === 'slow'
        ? new Promise((resolve) => setTimeout(() => resolve(ok([{ id: 's', title: 'S' }])), 1000))
        : Promise.resolve(ok([{ id: 'f', title: 'F' }]))
    )
    const pending = collectGlance([provider('slow'), provider('fast')], invoke)
    await vi.advanceTimersByTimeAsync(GLANCE_TIMEOUT_MS + 1)
    const result = await pending
    expect(result.map((r) => r.providerId)).toEqual(['fast'])
  })

  it('returns [] without providers', async () => {
    const invoke = vi.fn()
    expect(await collectGlance([], invoke)).toEqual([])
    expect(invoke).not.toHaveBeenCalled()
  })
})
