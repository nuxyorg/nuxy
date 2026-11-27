// cspell:words bağlantı netw
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createMockCore } from '@nuxyorg/extension-sdk/testing'
import type { CheckResult, HistoryEntry, RunSnapshot, StatusResult } from '../types.ts'
import type { RunChecksOptions } from '../utils/runner.ts'
import { healthyResults, patch } from './helpers.ts'

const runner = vi.hoisted(() => ({
  calls: [] as Array<{
    opts: RunChecksOptions
    resolve: (r: CheckResult[]) => void
    reject: (e: Error) => void
  }>,
}))

vi.mock('../utils/runner.ts', async () => {
  const actual = await vi.importActual<typeof import('../utils/runner.ts')>('../utils/runner.ts')
  return {
    ...actual,
    runChecks: vi.fn(
      (opts: RunChecksOptions) =>
        new Promise<CheckResult[]>((resolve, reject) => {
          runner.calls.push({ opts, resolve, reject })
          opts.signal.addEventListener('abort', () =>
            reject(new DOMException('aborted', 'AbortError'))
          )
        })
    ),
  }
})

import { HISTORY_MAX, register } from '../backend.ts'
import manifest from '../manifest.json'

let core: any
let handlers: Record<string, (payload?: any) => Promise<any>>
let publicChannels: Set<string>
let stored: unknown
let settings: Record<string, unknown>

function setup(initial: unknown = null, settingValues: Record<string, unknown> = {}): void {
  stored = initial
  settings = settingValues
  runner.calls = []
  ;({ core, handlers, publicChannels } = createMockCore({
    storage: {
      read: vi.fn(async () => stored),
      write: vi.fn(async (_f: string, data: unknown) => {
        stored = JSON.parse(JSON.stringify(data))
      }),
    },
    settings: {
      read: vi.fn(async (key: string) => settings[key] ?? null),
      write: vi.fn(),
    },
  }))
  core.i18n.t = vi.fn((key: string) => (key === 'provider.title' ? 'Diagnose the connection' : key))
  register(core)
}

const flush = () => vi.advanceTimersByTimeAsync(0)
const status = (): Promise<StatusResult> => handlers.status()
const entry = (at: number): HistoryEntry => ({
  at,
  score: { overall: 90, grade: 'great' },
  rule: 'healthy',
  params: {},
})

describe('network-doctor backend', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 10, 24, 10, 0))
    setup()
  })
  afterEach(() => vi.useRealTimers())

  it('registers a tool and a provider; eval, open and diagSummary are public', () => {
    expect(core.registry.registerTool).toHaveBeenCalledWith({ name: 'network-doctor' })
    expect(core.registry.registerProvider).toHaveBeenCalledWith({ name: 'network-doctor' })
    expect([...publicChannels].sort()).toEqual(['diagSummary', 'eval', 'open'])
    expect(manifest.ipc.public.sort()).toEqual(['diagSummary', 'eval', 'open'])
    expect(manifest.capabilities.callable).toBe(true)
    expect((manifest as { listedUnder?: string }).listedUnder).toBe('com.nuxy.pc-health')
    expect(manifest.permissions).toEqual(['shell', 'network', 'storage'])
  })

  it('has no run before the first one, and reports the mask setting', async () => {
    setup([entry(2), entry(1), { junk: true }], { maskAddresses: false })
    const s = await status()
    expect(s.run).toBeNull()
    expect(s.history.map((h) => h.at)).toEqual([2, 1])
    expect(s.maskAddresses).toBe(false)
  })

  it('run starts the checks with the settings and a spawn-based exec', async () => {
    setup(null, { pingTarget: '-f', dnsDomains: 'example.org' })
    const started: RunSnapshot = await handlers.run()
    await flush()
    expect(started.status).toBe('running')
    expect(runner.calls).toHaveLength(1)
    const { opts } = runner.calls[0]
    expect(opts.settings.pingTarget).toBe('1.1.1.1')
    expect(opts.settings.dnsDomains).toEqual(['example.org'])
    core.shell.spawn.mockReturnValue({ onData: vi.fn(), onClose: vi.fn(), kill: vi.fn() })
    void opts.exec('ip', ['-j', 'route'])
    expect(core.shell.spawn).toHaveBeenCalledWith('sh', [
      '-c',
      'exec "$0" "$@" 2>&1',
      'ip',
      '-j',
      'route',
    ])
  })

  it('shows each check as it finishes', async () => {
    await handlers.run()
    await flush()
    const partial = healthyResults().map((r, i) =>
      i < 3 ? r : { ...r, status: 'running' as const }
    )
    runner.calls[0].opts.onUpdate!(partial)
    const s = (await status()).run!
    expect(s.status).toBe('running')
    expect(s.results.filter((r) => r.status === 'running')).toHaveLength(9)
    expect(s.verdict).toBeNull()
  })

  it('a second run while running does not start another', async () => {
    await handlers.run()
    await handlers.run()
    await flush()
    expect(runner.calls).toHaveLength(1)
  })

  it('a finished run has a verdict and a score, and is saved to the history', async () => {
    setup([entry(1)])
    await handlers.run()
    await flush()
    runner.calls[0].resolve(healthyResults())
    await flush()
    const s = await status()
    expect(s.run).toMatchObject({
      status: 'done',
      verdict: { rule: 'healthy' },
      score: { overall: 100, grade: 'great' },
      finishedAt: Date.now(),
    })
    expect(s.history[0]).toEqual({
      at: Date.now(),
      score: { overall: 100, grade: 'great' },
      rule: 'healthy',
      params: {},
    })
    expect(s.history).toHaveLength(2)
  })

  it(`keeps the ${HISTORY_MAX} newest reports`, async () => {
    setup(Array.from({ length: HISTORY_MAX }, (_, i) => entry(HISTORY_MAX - i)))
    await handlers.run()
    await flush()
    runner.calls[0].resolve(healthyResults())
    await flush()
    const h = (await status()).history
    expect(h).toHaveLength(HISTORY_MAX)
    expect(h.at(-1)!.at).toBe(2)
    expect(HISTORY_MAX).toBe(30)
  })

  it('keepHistory off saves nothing', async () => {
    setup(null, { keepHistory: false })
    await handlers.run()
    await flush()
    runner.calls[0].resolve(healthyResults())
    await flush()
    expect((await status()).run!.status).toBe('done')
    expect(core.storage.write).not.toHaveBeenCalled()
  })

  it('cancel stops the run, kills its commands and marks unfinished checks', async () => {
    await handlers.run()
    await flush()
    runner.calls[0].opts.onUpdate!(
      healthyResults().map((r) => (r.id === 'mtu' ? { ...r, status: 'running' as const } : r))
    )
    const s: RunSnapshot = await handlers.cancel()
    await flush()
    expect(runner.calls[0].opts.signal.aborted).toBe(true)
    expect(s.status).toBe('cancelled')
    expect(s.results.find((r) => r.id === 'mtu')).toMatchObject({
      status: 'skipped',
      reason: 'cancelled',
    })
    expect((await status()).run!.status).toBe('cancelled')
    expect(core.storage.write).not.toHaveBeenCalled()
  })

  it('cancel without a running run changes nothing', async () => {
    expect(await handlers.cancel()).toBeNull()
  })

  it('an unexpected runner error is reported, not thrown', async () => {
    await handlers.run()
    await flush()
    runner.calls[0].reject(new Error('boom'))
    await flush()
    expect((await status()).run).toMatchObject({ status: 'error', error: 'boom' })
  })

  it('openPortal opens the captive portal of the finished run, nothing else', async () => {
    expect(await handlers.openPortal()).toBe(false)
    await handlers.run()
    await flush()
    runner.calls[0].resolve(
      patch(healthyResults(), 'captive', {
        status: 'fail',
        details: { status: 302, location: 'http://login.example.net/' },
      })
    )
    await flush()
    expect(await handlers.openPortal({ url: 'file:///etc/passwd' })).toBe(true)
    expect(core.shell.open).toHaveBeenCalledWith('http://login.example.net/')
  })

  it('clearHistory empties the stored history', async () => {
    setup([entry(2)])
    await handlers.clearHistory()
    expect(stored).toEqual([])
  })

  it('eval offers to open the tool for network words in en, tr and ja', async () => {
    for (const text of [
      'internet',
      'Network',
      'wifi',
      'dns',
      'ağ',
      'bağlantı',
      'ネットワーク',
      'netw',
    ]) {
      const res = await handlers.eval({ text })
      expect(res.items).toHaveLength(1)
      expect(res.items[0]).toMatchObject({
        title: 'Diagnose the connection',
        execute: { channel: 'open' },
      })
    }
    for (const text of ['', 'n', 'weather', 'internet speed of light', 'ag']) {
      expect((await handlers.eval({ text })).items).toEqual([])
    }
  })

  it('open returns the tool to open', async () => {
    expect(await handlers.open()).toEqual({ toolId: 'com.nuxy.network-doctor', query: '' })
  })

  it('diagSummary: the latest result for the PC Health hub, never starting a run', async () => {
    setup([entry(5)])
    core.i18n.t = vi.fn((key: string) => (key === 'hub.title' ? 'Network Doctor' : key))
    expect(await handlers.diagSummary({})).toMatchObject({
      toolId: 'com.nuxy.network-doctor',
      title: 'Network Doctor',
      headline: 'verdict.healthy',
      score: 90,
      grade: 'great',
      running: false,
      finishedAt: 5,
    })
    expect(runner.calls).toHaveLength(0)
  })
})
