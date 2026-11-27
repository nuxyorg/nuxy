import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createMockCore } from '@nuxyorg/extension-sdk/testing'
import type { HistoryEntry, SpeedResult, StatusResult } from '../types.ts'
import type { RunOptions, RunProgress } from '../utils/runner.ts'

const runner = vi.hoisted(() => ({
  calls: [] as Array<{
    opts: RunOptions
    resolve: (r: SpeedResult) => void
    reject: (e: Error) => void
  }>,
}))

vi.mock('../utils/runner.ts', async () => {
  const actual = await vi.importActual<typeof import('../utils/runner.ts')>('../utils/runner.ts')
  return {
    ...actual,
    runSpeedTest: vi.fn(
      (opts: RunOptions) =>
        new Promise<SpeedResult>((resolve, reject) => {
          runner.calls.push({ opts, resolve, reject })
          opts.signal?.addEventListener('abort', () =>
            reject(new DOMException('aborted', 'AbortError'))
          )
        })
    ),
  }
})

import { register } from '../backend.ts'
import manifest from '../manifest.json'

const RESULT: SpeedResult = {
  pingMs: 12,
  pingMinMs: 9,
  pingMaxMs: 20,
  jitterMs: 1.5,
  downloadMbps: 480,
  downloadPeakMbps: 510,
  uploadMbps: 52,
  uploadPeakMbps: 55,
  loadedDownMs: 40,
  loadedDownJitterMs: 3,
  loadedUpMs: 90,
  loadedUpJitterMs: 8,
  server: { colo: 'IST', city: 'Istanbul', country: 'TR' },
  ip: '203.0.113.7',
  isp: 'Example Net (AS64500)',
  bytesDown: 300_000_000,
  bytesUp: 40_000_000,
}

const entry = (at: number): HistoryEntry => ({ ...RESULT, at })

let core: any
let handlers: Record<string, (payload?: any) => Promise<any>>
let publicChannels: Set<string>
let stored: unknown

function setup(initial: unknown = null): void {
  stored = initial
  runner.calls = []
  ;({ core, handlers, publicChannels } = createMockCore({
    storage: {
      read: vi.fn(async () => stored),
      write: vi.fn(async (_f: string, data: unknown) => {
        stored = JSON.parse(JSON.stringify(data))
      }),
    },
  }))
  register(core)
}

const flush = () => vi.advanceTimersByTimeAsync(0)
const status = (): Promise<StatusResult> => handlers.status()
const progress = (p: Partial<RunProgress>) =>
  runner.calls.at(-1)!.opts.onProgress!({
    phase: 'download',
    phaseProgress: 0.5,
    liveMbps: 300,
    result: { ...RESULT, downloadMbps: null, uploadMbps: null },
    ...p,
  })

describe('speed-test backend', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 10, 24, 10, 0))
    setup()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('registers the tool; only diagSummary is public', () => {
    expect(core.registry.registerTool).toHaveBeenCalledWith({ name: 'speed-test' })
    expect([...publicChannels]).toEqual(['diagSummary'])
    expect(manifest.ipc.public).toEqual(['diagSummary'])
    expect(manifest.capabilities.callable).toBe(true)
    expect((manifest as { listedUnder?: string }).listedUnder).toBe('com.nuxy.pc-health')
    expect(manifest.permissions).toEqual(['network', 'storage'])
  })

  it('has no run before the first start, and loads the history from storage', async () => {
    setup([entry(2), entry(1)])
    const s = await status()
    expect(s.run).toBeNull()
    expect(s.history.map((h) => h.at)).toEqual([2, 1])
  })

  it('drops unreadable history entries', async () => {
    setup([entry(2), { at: 'x' }, null, 'junk'])
    expect((await status()).history.map((h) => h.at)).toEqual([2])
    setup({ not: 'a list' })
    expect((await status()).history).toEqual([])
  })

  it('start runs a test in the background and reports its progress', async () => {
    const started = await handlers.start()
    expect(started.status).toBe('running')
    expect(started.phase).toBe('latency')
    expect(runner.calls).toHaveLength(1)
    progress({ phase: 'download', phaseProgress: 0.5, liveMbps: 300 })
    const s = (await status()).run!
    expect(s).toMatchObject({ status: 'running', phase: 'download', liveMbps: 300 })
    expect(s.phaseProgress).toBe(0.5)
  })

  it('a second start while running does not start another test', async () => {
    await handlers.start()
    await handlers.start()
    expect(runner.calls).toHaveLength(1)
  })

  it('a finished test is done and saved to the history, newest first', async () => {
    setup([entry(1)])
    await handlers.start()
    runner.calls[0].resolve(RESULT)
    await flush()
    const s = await status()
    expect(s.run).toMatchObject({ status: 'done', result: RESULT, liveMbps: null })
    expect(s.run!.finishedAt).toBe(Date.now())
    expect(s.history[0]).toEqual({ ...RESULT, at: Date.now() })
    expect(s.history).toHaveLength(2)
    expect((stored as HistoryEntry[])[0].downloadMbps).toBe(480)
  })

  it('keeps the 20 newest results', async () => {
    setup(Array.from({ length: 20 }, (_, i) => entry(20 - i)))
    await handlers.start()
    runner.calls[0].resolve(RESULT)
    await flush()
    const h = (await status()).history
    expect(h).toHaveLength(20)
    expect(h.at(-1)!.at).toBe(2)
  })

  it('cancel stops the test without saving it', async () => {
    await handlers.start()
    const s = await handlers.cancel()
    await flush()
    expect(runner.calls[0].opts.signal?.aborted).toBe(true)
    expect(s.status).toBe('cancelled')
    expect((await status()).run!.status).toBe('cancelled')
    expect(core.storage.write).not.toHaveBeenCalled()
  })

  it('cancel without a running test changes nothing', async () => {
    expect(await handlers.cancel()).toBeNull()
  })

  it('a failed test reports the error and is not saved', async () => {
    await handlers.start()
    runner.calls[0].reject(new TypeError('fetch failed'))
    await flush()
    const s = (await status()).run!
    expect(s.status).toBe('error')
    expect(s.error).toBe('fetch failed')
    expect(core.storage.write).not.toHaveBeenCalled()
  })

  it('a new start after a finished test runs again', async () => {
    await handlers.start()
    runner.calls[0].resolve(RESULT)
    await flush()
    const again = await handlers.start()
    expect(again.status).toBe('running')
    expect(again.result.downloadMbps).toBeNull()
    expect(runner.calls).toHaveLength(2)
  })

  it('clearHistory empties the stored history', async () => {
    setup([entry(2), entry(1)])
    await handlers.clearHistory()
    expect(stored).toEqual([])
    expect((await status()).history).toEqual([])
  })

  it('diagSummary: the latest saved test for the PC Health hub, never starting one', async () => {
    setup([entry(5)])
    core.i18n.t = vi.fn((key: string) => key)
    expect(await handlers.diagSummary({})).toMatchObject({
      toolId: 'com.nuxy.speed-test',
      title: 'hub.title',
      headline: 'hub.headline',
      running: false,
      finishedAt: 5,
    })
    expect(runner.calls).toHaveLength(0)
  })
})
