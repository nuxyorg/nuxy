import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const hoisted = vi.hoisted(async () => {
  const h = await import('@nuxyorg/extension-sdk/testing')
  h.setupDomGlobals({
    ipc: { invoke: vi.fn() },
    shell: {
      registerShellActions: vi.fn(),
      refreshShellActions: vi.fn(),
      controlOmniBar: vi.fn(),
      setSearchPlaceholder: vi.fn(),
    },
    events: { on: vi.fn(() => () => {}) },
  })
  return h
})

vi.mock('@nuxyorg/core', async () => {
  const actual = await vi.importActual<typeof import('@nuxyorg/core')>('@nuxyorg/core')
  return (await hoisted).createNuxyCoreMock(actual as Record<string, unknown>)
})

import { flattenShellActions, flattenTranslations } from '@nuxyorg/core'
import type { ShellAction } from '@nuxyorg/core'
import { POLL_MS, SpeedTestController } from '../controller.ts'
import type { HistoryEntry, RunSnapshot, SpeedResult, StatusResult } from '../types.ts'
import enLocale from '../locales/en.json'

const enTranslations = flattenTranslations(enLocale)

const EMPTY: SpeedResult = {
  pingMs: null,
  pingMinMs: null,
  pingMaxMs: null,
  jitterMs: null,
  downloadMbps: null,
  downloadPeakMbps: null,
  uploadMbps: null,
  uploadPeakMbps: null,
  loadedDownMs: null,
  loadedDownJitterMs: null,
  loadedUpMs: null,
  loadedUpJitterMs: null,
  server: null,
  ip: null,
  isp: null,
  bytesDown: 0,
  bytesUp: 0,
}
const FULL: SpeedResult = {
  pingMs: 12.2,
  pingMinMs: 9.1,
  pingMaxMs: 20.4,
  jitterMs: 1.46,
  downloadMbps: 480.4,
  downloadPeakMbps: 512.2,
  uploadMbps: 52.04,
  uploadPeakMbps: 55.5,
  loadedDownMs: 40,
  loadedDownJitterMs: 3.04,
  loadedUpMs: 90,
  loadedUpJitterMs: 8.2,
  server: { colo: 'IST', city: 'Istanbul', country: 'TR' },
  ip: '203.0.113.7',
  isp: 'Example Net (AS64500)',
  bytesDown: 312_000_000,
  bytesUp: 41_000_000,
}
const AT = new Date(2026, 10, 24, 9, 5).getTime()

let server: StatusResult
let calls: string[]

const running = (patch: Partial<RunSnapshot> = {}): RunSnapshot => ({
  status: 'running',
  phase: 'latency',
  phaseProgress: 0,
  liveMbps: null,
  result: EMPTY,
  startedAt: AT,
  finishedAt: null,
  error: null,
  ...patch,
})

const all = (c: SpeedTestController): ShellAction[] => flattenShellActions(c.getKeyActions())
const action = (c: SpeedTestController, id: string) => {
  const a = all(c).find((x) => x.id === id)
  if (!a) throw new Error(`no action ${id}`)
  return a
}
const settle = () => vi.advanceTimersByTimeAsync(0)

describe('SpeedTestController', () => {
  let c: SpeedTestController
  let clipboard: ReturnType<typeof vi.fn>

  beforeEach(async () => {
    vi.useFakeTimers()
    vi.setSystemTime(AT)
    server = { run: null, history: [] }
    calls = []
    clipboard = vi.fn(async () => {})
    Object.defineProperty(globalThis.navigator, 'clipboard', {
      value: { writeText: clipboard },
      configurable: true,
    })
    const ipcInvoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    ipcInvoke.mockImplementation(async (_ext: string, channel: string) => {
      if (channel === 'getExtensionTranslations') {
        return { success: true, data: { locale: 'en', dir: 'ltr', translations: enTranslations } }
      }
      calls.push(channel)
      if (channel === 'start') {
        server = { ...server, run: running() }
        return { success: true, data: server.run }
      }
      if (channel === 'cancel') {
        server = { ...server, run: { ...server.run!, status: 'cancelled' } }
        return { success: true, data: server.run }
      }
      if (channel === 'clearHistory') {
        server = { ...server, history: [] }
        return { success: true, data: null }
      }
      return { success: true, data: server }
    })
    c = new SpeedTestController(() => {})
    c.connect()
    await settle()
  })

  afterEach(() => {
    c.disconnect()
    vi.useRealTimers()
  })

  it('loads the status; Ctrl+R starts a test', async () => {
    expect(calls).toEqual(['status'])
    expect(c.headline).toBe('—')
    const primary = action(c, 'speed-test-again')
    expect(primary.label).toBe('Start test')
    primary.handler!()
    await settle()
    expect(calls).toContain('start')
    expect(c.state.run?.status).toBe('running')
    expect(action(c, 'speed-test-again').label).toBe('Stop')
  })

  it('polls while a test runs and stops polling once it is done', async () => {
    action(c, 'speed-test-again').handler!()
    await settle()
    server = { ...server, run: running({ phase: 'download', phaseProgress: 0.5, liveMbps: 312.3 }) }
    await vi.advanceTimersByTimeAsync(POLL_MS)
    expect(c.phaseLabel).toBe('Download')
    expect(c.headline).toBe('312')
    expect(c.percent).toBe(33)
    server = {
      run: running({ status: 'done', phase: 'upload', phaseProgress: 1, result: FULL }),
      history: [{ ...FULL, at: AT }],
    }
    await vi.advanceTimersByTimeAsync(POLL_MS)
    expect(c.phaseLabel).toBe('Done')
    expect(c.headline).toBe(String(c.score!.overall))
    const n = calls.length
    await vi.advanceTimersByTimeAsync(POLL_MS * 5)
    expect(calls.length).toBe(n)
    expect(action(c, 'speed-test-again').label).toBe('Run again')
  })

  it('Ctrl+R while running stops the test', async () => {
    action(c, 'speed-test-again').handler!()
    await settle()
    action(c, 'speed-test-again').handler!()
    await settle()
    expect(calls.at(-1)).toBe('cancel')
    expect(c.phaseLabel).toBe('Stopped')
  })

  it('splits the result into speed, latency and connection panels', async () => {
    server = { run: running({ status: 'done', phase: 'upload', result: FULL }), history: [] }
    await c.load()
    expect(c.speedRows).toEqual([
      { label: 'Download', value: '480 Mbps · peak 512 Mbps' },
      { label: 'Upload', value: '52.0 Mbps · peak 55.5 Mbps' },
    ])
    expect(c.latencyRows).toEqual([
      { label: 'Ping', value: '12 ms · 9.1–20 ms' },
      { label: 'Jitter', value: '1.5 ms' },
      { label: 'While downloading', value: '40 ms · jitter 3.0 ms' },
      { label: 'While uploading', value: '90 ms · jitter 8.2 ms' },
    ])
    expect(c.connectionRows).toEqual([
      { label: 'Server', value: 'Istanbul (IST)' },
      { label: 'Provider', value: 'Example Net (AS64500)' },
      { label: 'IP address', value: '203.0.113.7' },
      { label: 'Data used', value: '312 MB down · 41 MB up' },
    ])
  })

  it('shows dashes for what is not measured yet and leaves out unknown details', async () => {
    server = { run: running(), history: [] }
    await c.load()
    expect(c.speedRows.map((r) => r.value)).toEqual(['—', '—'])
    expect(c.latencyRows.map((r) => r.value)).toEqual(['—', '—'])
    expect(c.connectionRows).toEqual([])
    expect(c.scoreRows).toEqual([])
  })

  it('scores a finished test: the score is the headline, with a grade per use', async () => {
    server = { run: running({ status: 'done', phase: 'upload', result: FULL }), history: [] }
    await c.load()
    expect(c.score?.overall).toBeGreaterThan(80)
    expect(c.headline).toBe(String(c.score!.overall))
    expect(c.headlineUnit).toBe('Score')
    expect(c.percent).toBe(c.score!.overall)
    const rows = c.scoreRows
    expect(rows.map((r) => r.label)).toEqual(['Overall', 'Streaming', 'Gaming', 'Video calls'])
    expect(rows[0].value).toMatch(/^\d+ \/ 100 · (Great|Good)$/)
    expect(['Great', 'Good', 'Average', 'Poor']).toContain(rows[1].value)
  })

  it('shows live Mbps, not a score, while a test runs', async () => {
    server = { run: running({ phase: 'download', liveMbps: 99.94 }), history: [] }
    await c.load()
    expect(c.score).toBeNull()
    expect(c.headline).toBe('99.9')
    expect(c.headlineUnit).toBe('Mbps')
  })

  it('lists earlier tests newest first', async () => {
    const h: HistoryEntry[] = [
      { ...FULL, at: AT },
      { ...FULL, downloadMbps: 9.53, uploadMbps: 1.2, pingMs: 31, at: AT - 86_400_000 },
    ]
    server = { run: null, history: h }
    await c.load()
    const rows = c.historyRows
    expect(rows).toHaveLength(2)
    expect(rows[0].value).toMatch(/^↓ 480 Mbps · ↑ 52\.0 Mbps · 12 ms · score \d+$/)
    expect(rows[1].value).toMatch(/^↓ 9\.5 Mbps · ↑ 1\.2 Mbps · 31 ms · score \d+$/)
    expect(rows[0].label).toContain('09:05')
  })

  it('Ctrl+C copies the latest result', async () => {
    expect(action(c, 'speed-test-copy').activeOn?.()).toBe(false)
    server = { run: null, history: [{ ...FULL, at: AT }] }
    await c.load()
    const copy = action(c, 'speed-test-copy')
    expect(copy.activeOn?.()).toBe(true)
    copy.handler!()
    await settle()
    expect(clipboard).toHaveBeenCalledWith(
      expect.stringMatching(
        /^Download 480 Mbps · Upload 52\.0 Mbps · Ping 12 ms · Jitter 1\.5 ms · Score \d+\/100$/
      )
    )
  })

  it('clearing the history is a Ctrl+K action, offered only with a history', async () => {
    expect(action(c, 'speed-test-clear').activeOn?.()).toBe(false)
    server = { run: null, history: [{ ...FULL, at: AT }] }
    await c.load()
    const clear = action(c, 'speed-test-clear')
    expect(clear.key).toBeUndefined() // Ctrl+K only
    expect(clear.showInMenu).toBe(true)
    clear.handler!()
    await settle()
    expect(calls).toContain('clearHistory')
    expect(c.state.history).toEqual([])
  })

  it('shows a failed test as an error', async () => {
    server = { run: running({ status: 'error', error: 'fetch failed' }), history: [] }
    await c.load()
    expect(c.phaseLabel).toBe('Failed')
    expect(c.errorText).toBe('Speed test failed: fetch failed')
  })
  it('Ctrl+R is the run key; Enter does nothing', () => {
    const again = action(c, 'speed-test-again')
    expect(again.key).toBe('r')
    expect(again.modifiers).toEqual(['ctrl'])
    expect(flattenShellActions(c.getKeyActions()).some((a) => a.key === 'Enter')).toBe(false)
  })

  it('↑↓ scroll the right panel only when it overflows; no PgUp/PgDn', () => {
    const el = { scrollHeight: 100, clientHeight: 200, scrollTop: 0 } as unknown as HTMLElement
    c.setDetailEl(el)
    expect(action(c, 'speed-test-scroll-pos').activeOn?.()).toBe(false)
    ;(el as unknown as { scrollHeight: number }).scrollHeight = 900
    c.syncDetailScroll()
    expect(action(c, 'speed-test-scroll-pos').activeOn?.()).toBe(true)
    const keys = flattenShellActions(c.getKeyActions()).map((a) => a.key)
    expect(keys).not.toContain('PageUp')
    expect(keys).not.toContain('PageDown')
  })
})
