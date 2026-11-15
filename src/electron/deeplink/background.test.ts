import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const { mockWorkers, mockLog } = vi.hoisted(() => ({
  mockWorkers: new Map<string, { postMessage: ReturnType<typeof vi.fn> }>(),
  mockLog: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), silly: vi.fn() },
}))

vi.mock('@nuxyorg/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nuxyorg/core')>()
  return { ...actual, kernelLogger: { child: () => mockLog } }
})
vi.mock('../spawn/active-workers.js', () => ({ activeWorkers: mockWorkers }))

import {
  BACKGROUND_DEEPLINKS_PER_SECOND,
  deliverBackgroundDeeplink,
  resetBackgroundDeeplinkLimits,
} from './background.js'
import { DEEPLINK_BACKGROUND_EVENT_TYPE, type DeeplinkPayload } from '@nuxyorg/core'

function payload(extensionId = 'com.nuxy.beaver', d = 'secret'): DeeplinkPayload {
  return { extensionId, path: 'media', query: { d }, source: 'external' }
}

describe('deliverBackgroundDeeplink', () => {
  let worker: { postMessage: ReturnType<typeof vi.fn> }

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
    vi.clearAllMocks()
    mockWorkers.clear()
    resetBackgroundDeeplinkLimits()
    worker = { postMessage: vi.fn() }
    mockWorkers.set('com.nuxy.beaver', worker)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('posts the payload to the extension worker as a deeplink:background event', () => {
    expect(deliverBackgroundDeeplink(payload())).toEqual({ ok: true, background: true })
    expect(worker.postMessage).toHaveBeenCalledWith({
      kind: 'event',
      type: DEEPLINK_BACKGROUND_EVENT_TYPE,
      payload: payload(),
    })
  })

  it('drops the payload with a warning when the worker is not running', () => {
    mockWorkers.clear()
    expect(deliverBackgroundDeeplink(payload())).toEqual({ ok: false, error: 'no-worker' })
    expect(mockLog.warn).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(mockLog.warn.mock.calls)).not.toContain('secret')
  })

  it(`allows ${BACKGROUND_DEEPLINKS_PER_SECOND} per second per extension and drops the rest`, () => {
    for (let i = 0; i < BACKGROUND_DEEPLINKS_PER_SECOND; i++) {
      expect(deliverBackgroundDeeplink(payload()).ok).toBe(true)
    }
    expect(deliverBackgroundDeeplink(payload())).toEqual({ ok: false, error: 'rate-limited' })
    expect(worker.postMessage).toHaveBeenCalledTimes(BACKGROUND_DEEPLINKS_PER_SECOND)

    vi.advanceTimersByTime(1000)
    expect(deliverBackgroundDeeplink(payload()).ok).toBe(true)
  })

  it('refills gradually (token bucket)', () => {
    for (let i = 0; i < BACKGROUND_DEEPLINKS_PER_SECOND; i++) deliverBackgroundDeeplink(payload())
    vi.advanceTimersByTime(200)
    expect(deliverBackgroundDeeplink(payload()).ok).toBe(true)
    expect(deliverBackgroundDeeplink(payload()).ok).toBe(false)
  })

  it('limits each extension separately', () => {
    const other = { postMessage: vi.fn() }
    mockWorkers.set('com.nuxy.other', other)
    for (let i = 0; i < BACKGROUND_DEEPLINKS_PER_SECOND + 2; i++)
      deliverBackgroundDeeplink(payload())
    expect(deliverBackgroundDeeplink(payload('com.nuxy.other')).ok).toBe(true)
  })

  it('warns at most once per second while dropping', () => {
    for (let i = 0; i < 50; i++) deliverBackgroundDeeplink(payload())
    expect(mockLog.warn).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1000)
    for (let i = 0; i < 50; i++) deliverBackgroundDeeplink(payload())
    expect(mockLog.warn).toHaveBeenCalledTimes(2)
    expect(JSON.stringify(mockLog.warn.mock.calls)).not.toContain('secret')
  })
})
