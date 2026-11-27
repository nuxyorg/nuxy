import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { StatusPoller, historyTimeLabel, missingPackages, shouldAutoRun } from '../run-view.ts'

describe('historyTimeLabel', () => {
  it('gives the short date and a zero-padded 24h time', () => {
    const at = new Date(2026, 10, 3, 7, 5).getTime()
    expect(historyTimeLabel(at, 'en')).toBe('Nov 3 07:05')
  })
})

describe('missingPackages', () => {
  it('maps missing programs to their packages, once each', () => {
    const results = [
      { reason: 'missing', details: { missing: 'dig' } },
      { reason: 'missing', details: { missing: 'dig' } },
      { reason: 'missing', details: { missing: 'foo' } },
      { reason: 'cancelled', details: { missing: 'ping' } },
      { details: {} },
    ]
    expect(missingPackages(results, { dig: 'bind' })).toEqual(['bind', 'foo'])
  })
})

describe('shouldAutoRun', () => {
  const done = (finishedAt: number | null) => ({ status: 'done', finishedAt })

  it('runs when loaded without a previous run', () => {
    expect(shouldAutoRun({ loaded: true, error: null, run: null }, 0, 1000)).toBe(true)
  })

  it('does not run before loading, after an error, or while running', () => {
    expect(shouldAutoRun({ loaded: false, error: null, run: null }, 0, 1000)).toBe(false)
    expect(shouldAutoRun({ loaded: true, error: 'x', run: null }, 0, 1000)).toBe(false)
    const running = { status: 'running', finishedAt: null }
    expect(shouldAutoRun({ loaded: true, error: null, run: running }, 0, 1000)).toBe(false)
  })

  it('runs again only once the last run is old enough', () => {
    expect(shouldAutoRun({ loaded: true, error: null, run: done(100) }, 1000, 1000)).toBe(false)
    expect(shouldAutoRun({ loaded: true, error: null, run: done(100) }, 1101, 1000)).toBe(true)
    expect(shouldAutoRun({ loaded: true, error: null, run: done(null) }, 9999, 1000)).toBe(false)
  })
})

describe('StatusPoller', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  function setup(over: { running?: boolean; active?: boolean } = {}) {
    const state = { running: over.running ?? false, active: over.active ?? true }
    const onData = vi.fn()
    const onError = vi.fn()
    const fetch = vi.fn(async () => 'status')
    const poller = new StatusPoller<string>({
      fetch,
      intervalMs: 100,
      isActive: () => state.active,
      isRunning: () => state.running,
      onData,
      onError,
    })
    return { state, poller, onData, onError, fetch }
  }

  it('loads and hands the status over', async () => {
    const { poller, onData } = setup()
    await poller.load()
    expect(onData).toHaveBeenCalledWith('status')
  })

  it('drops a reply that a newer load or an invalidate made stale', async () => {
    const { poller, onData, fetch } = setup()
    let release!: (v: string) => void
    fetch.mockImplementationOnce(() => new Promise<string>((r) => (release = r)))
    const p = poller.load()
    poller.invalidate()
    release('old')
    await p
    expect(onData).not.toHaveBeenCalled()
  })

  it('reports load errors unless stale', async () => {
    const { poller, onError, fetch } = setup()
    fetch.mockRejectedValueOnce(new Error('down'))
    await poller.load()
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'down' }))
  })

  it('polls only while active and running', async () => {
    const { state, poller, fetch } = setup({ running: true })
    poller.schedule()
    await vi.advanceTimersByTimeAsync(100)
    expect(fetch).toHaveBeenCalledTimes(1)

    state.running = false
    poller.schedule()
    await vi.advanceTimersByTimeAsync(500)
    expect(fetch).toHaveBeenCalledTimes(1)

    state.running = true
    state.active = false
    poller.schedule()
    await vi.advanceTimersByTimeAsync(500)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('stop() cancels a pending poll', async () => {
    const { poller, fetch } = setup({ running: true })
    poller.schedule()
    poller.stop()
    await vi.advanceTimersByTimeAsync(500)
    expect(fetch).not.toHaveBeenCalled()
  })
})
