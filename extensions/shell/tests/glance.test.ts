import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  collectGlance,
  decideFooterCompact,
  glanceChips,
  GLANCE_TIMEOUT_MS,
} from '../utils/glance.ts'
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

describe('glanceChips', () => {
  const withIcon = (id: string, icon?: string): Provider =>
    ({ id, manifest: { id, name: id, providerGlance: true, icon } }) as unknown as Provider

  it('keeps the full text and uses the provider short form for the compact bar', () => {
    const chips = glanceChips(
      [{ id: 'w', title: 'Istanbul 21°', glanceShort: '21°', icon: 'sun', providerId: 'weather' }],
      [withIcon('weather', 'cloud-sun')]
    )
    expect(chips).toEqual([{ text: 'Istanbul 21°', short: '21°', icon: 'sun' }])
  })

  it('falls back to the provider manifest icon and to the full title', () => {
    const chips = glanceChips(
      [{ id: 'c', title: 'Tokyo 03:12', providerId: 'clock' }],
      [withIcon('clock', 'globe')]
    )
    expect(chips).toEqual([{ text: 'Tokyo 03:12', short: 'Tokyo 03:12', icon: 'globe' }])
  })

  it('ignores a blank short form and works without any icon', () => {
    const chips = glanceChips([{ id: 'x', title: 'X', glanceShort: '  ', providerId: 'x' }], [])
    expect(chips).toEqual([{ text: 'X', short: 'X', icon: undefined }])
  })
})

describe('decideFooterCompact', () => {
  const full = { compact: false, fit: null }

  it('stays full while nothing is cut', () => {
    expect(decideFooterCompact(full, { key: 'a', barWidth: 600, overflow: 0 })).toEqual(full)
  })

  it('goes compact when the texts are cut, remembering the width the full form needs', () => {
    expect(decideFooterCompact(full, { key: 'a', barWidth: 400, overflow: 120 })).toEqual({
      compact: true,
      fit: { key: 'a', needed: 520 },
    })
  })

  it('ignores sub-pixel overflow', () => {
    expect(decideFooterCompact(full, { key: 'a', barWidth: 400, overflow: 0.5 }).compact).toBe(
      false
    )
  })

  it('stays compact until the bar is wide enough for the full form again', () => {
    const compact = { compact: true, fit: { key: 'a', needed: 520 } }
    expect(decideFooterCompact(compact, { key: 'a', barWidth: 500, overflow: 0 })).toEqual(compact)
    expect(decideFooterCompact(compact, { key: 'a', barWidth: 520, overflow: 0 })).toEqual(full)
  })

  it('re-measures the full form when the texts change', () => {
    const compact = { compact: true, fit: { key: 'a', needed: 520 } }
    expect(decideFooterCompact(compact, { key: 'b', barWidth: 300, overflow: 0 })).toEqual(full)
  })
})
