// cspell:words sağlık
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createMockCore } from '@nuxyorg/extension-sdk/testing'
import type { CheckResult, HistoryEntry, RunSnapshot, StatusResult } from '../types.ts'
import { CHECK_IDS } from '../types.ts'
import type { RunChecksOptions } from '../utils/runner.ts'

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

import { HISTORY_MAX, matchesKeyword, register } from '../backend.ts'
import manifest from '../manifest.json'

let core: ReturnType<typeof createMockCore>['core']
let handlers: Record<string, (payload?: unknown) => Promise<unknown>>
let publicChannels: Set<string>
let stored: unknown
let settings: Record<string, unknown>

function healthyResults(): CheckResult[] {
  return CHECK_IDS.map((id) => ({ id, status: 'pass' as const, details: {} }))
}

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
    fs: {
      homedir: () => '/home/user',
      readDir: vi.fn(async () => []),
      readMany: vi.fn(async () => []),
    },
    shell: {
      spawn: vi.fn(),
      exec: vi.fn(),
      open: vi.fn(),
    },
  }))
  core.i18n.t = vi.fn((key: string) => (key === 'provider.title' ? 'Check PC health' : key))
  register(core)
}

const flush = () => vi.advanceTimersByTimeAsync(0)
const status = (): Promise<StatusResult> => handlers.status!() as Promise<StatusResult>
const entry = (at: number): HistoryEntry => ({
  at,
  score: { overall: 90, grade: 'great' },
  rule: 'healthy',
  params: {},
})

describe('matchesKeyword', () => {
  it('matches health keywords', () => {
    expect(matchesKeyword('health')).toBe(true)
    expect(matchesKeyword('hea')).toBe(true)
    expect(matchesKeyword('sağlık')).toBe(true)
    expect(matchesKeyword('xyz')).toBe(false)
  })
})

describe('pc-health backend', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 10, 24, 10, 0))
    setup()
  })
  afterEach(() => vi.useRealTimers())

  it('registers tool+provider; only eval and open are public', () => {
    expect(core.registry.registerTool).toHaveBeenCalledWith({ name: 'pc-health' })
    expect(core.registry.registerProvider).toHaveBeenCalledWith({ name: 'pc-health' })
    expect([...publicChannels].sort()).toEqual(['eval', 'open'])
    expect(manifest.ipc.public.sort()).toEqual(['eval', 'open'])
    expect(manifest.permissions).toEqual(['fs', 'shell', 'storage'])
  })

  it('status has no run before the first one', async () => {
    setup([entry(2), entry(1), { junk: true }])
    const s = await status()
    expect(s.run).toBeNull()
    expect(s.history.map((h) => h.at)).toEqual([2, 1])
  })

  it('run starts checks and saves history when done', async () => {
    const started = (await handlers.run!()) as RunSnapshot
    await flush()
    expect(started.status).toBe('running')
    expect(runner.calls).toHaveLength(1)
    expect(runner.calls[0]!.opts.home).toBe('/home/user')
    expect(runner.calls[0]!.opts.elevatedSmart).toBe(false)

    runner.calls[0]!.resolve(healthyResults())
    await flush()
    const s = await status()
    expect(s.run?.status).toBe('done')
    expect(s.run?.score?.overall).toBe(100)
    expect(s.run?.verdict?.rule).toBe('healthy')
    expect(s.history).toHaveLength(1)
    expect(s.history[0]!.rule).toBe('healthy')
  })

  it('runElevatedSmart sets elevatedSmart', async () => {
    await handlers.runElevatedSmart!()
    await flush()
    expect(runner.calls[0]!.opts.elevatedSmart).toBe(true)
  })

  it('cancel aborts a running scan', async () => {
    await handlers.run!()
    await flush()
    const cancelled = (await handlers.cancel!()) as RunSnapshot
    expect(cancelled.status).toBe('cancelled')
    await flush()
  })

  it('clearHistory empties storage', async () => {
    setup([entry(1)])
    await handlers.clearHistory!()
    const s = await status()
    expect(s.history).toEqual([])
  })

  it('eval returns an item for keywords', async () => {
    const res = (await handlers.eval!({ text: 'smart' })) as { items: Array<{ title: string }> }
    expect(res.items[0]?.title).toBe('Check PC health')
    const empty = (await handlers.eval!({ text: 'zzz' })) as { items: unknown[] }
    expect(empty.items).toEqual([])
  })

  it('caps history at HISTORY_MAX', async () => {
    const many = Array.from({ length: HISTORY_MAX }, (_, i) => entry(i + 1))
    setup(many)
    await handlers.run!()
    await flush()
    runner.calls[0]!.resolve(healthyResults())
    await flush()
    const s = await status()
    expect(s.history.length).toBeLessThanOrEqual(HISTORY_MAX)
  })
})
