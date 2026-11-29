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
import { PomodoroController, RELOAD_MS, formatClock } from '../controller.ts'
import type { PomodoroState } from '../types.ts'
import { DEFAULT_DURATIONS, initialState, pause, start } from '../utils/timer.ts'
import enLocale from '../locales/en.json'

const enTranslations = flattenTranslations(enLocale)
const NOW = new Date(2026, 10, 15, 10, 0).getTime()
const MIN = 60_000

let server: PomodoroState
let calls: Array<{ channel: string; payload: any }>

const omni = () => window.core!.shell!.controlOmniBar as ReturnType<typeof vi.fn>
const all = (c: PomodoroController): ShellAction[] => flattenShellActions(c.getKeyActions())
const action = (c: PomodoroController, id: string) => {
  const a = all(c).find((x) => x.id === id)
  if (!a) throw new Error(`no action ${id}`)
  return a
}
const settle = () => vi.advanceTimersByTimeAsync(0)

describe('formatClock', () => {
  it('formats mm:ss and h:mm:ss, rounding seconds up', () => {
    expect(formatClock(25 * MIN)).toBe('25:00')
    expect(formatClock(61_500)).toBe('01:02')
    expect(formatClock(0)).toBe('00:00')
    expect(formatClock(-5)).toBe('00:00')
    expect(formatClock(90 * MIN)).toBe('1:30:00')
  })
})

describe('PomodoroController', () => {
  let c: PomodoroController

  beforeEach(async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    server = initialState(DEFAULT_DURATIONS, NOW)
    calls = []
    omni().mockReset()
    const ipcInvoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    ipcInvoke.mockImplementation(async (_ext: string, channel: string, payload?: any) => {
      if (channel === 'getExtensionTranslations') {
        return { success: true, data: { locale: 'en', dir: 'ltr', translations: enTranslations } }
      }
      calls.push({ channel, payload })
      if (channel === 'start') server = start(server, Date.now(), payload)
      if (channel === 'toggle') server = pause(server, Date.now())
      if (channel === 'skip') server = { ...server, phase: 'shortBreak', status: 'idle' }
      if (channel === 'reset') server = initialState(DEFAULT_DURATIONS, Date.now())
      return { success: true, data: { state: server, durations: DEFAULT_DURATIONS } }
    })
    c = new PomodoroController(() => {})
    c.connect()
    await settle()
  })

  afterEach(() => {
    c.disconnect()
    vi.useRealTimers()
  })

  it('↑↓ scroll the details panel while it overflows (no list on the left)', () => {
    c.detailPanel.setEl({
      scrollHeight: 200,
      clientHeight: 200,
      scrollTop: 0,
    } as unknown as HTMLElement)
    expect(action(c, 'pomodoro-detail-scroll-pos').activeOn!()).toBe(false)
    c.detailPanel.setEl({
      scrollHeight: 900,
      clientHeight: 200,
      scrollTop: 0,
    } as unknown as HTMLElement)
    expect(action(c, 'pomodoro-detail-scroll-pos').activeOn!()).toBe(true)
    expect(action(c, 'pomodoro-detail-scroll-pos').key).toBe('ArrowDown')
  })

  it('loads the timer state', () => {
    expect(c.state.timer?.status).toBe('idle')
    expect(c.clock).toBe('25:00')
    expect(c.percent).toBe(0)
  })

  it('Enter starts a session with the typed task and clears the omnibar', async () => {
    c.setQuery('  write report ')
    expect(c.taskPreview).toBe('write report')
    expect(action(c, 'pomodoro-primary').label).toBe('Start focus')
    action(c, 'pomodoro-primary').handler!()
    await settle()
    expect(calls.at(-1)).toEqual({ channel: 'start', payload: { task: 'write report' } })
    expect(omni()).toHaveBeenCalledWith({ type: 'set', value: '' })
    expect(c.state.timer?.status).toBe('running')
  })

  it('shows live time and toggles pause while running', async () => {
    action(c, 'pomodoro-primary').handler!()
    await settle()
    await vi.advanceTimersByTimeAsync(5 * MIN)
    expect(c.clock).toBe('20:00')
    expect(c.percent).toBe(20)
    expect(action(c, 'pomodoro-primary').label).toBe('Pause')
    action(c, 'pomodoro-primary').handler!()
    await settle()
    expect(calls.at(-1)?.channel).toBe('toggle')
    expect(c.state.timer?.status).toBe('paused')
  })

  it('skip and reset call the backend; reset is a hold action', async () => {
    action(c, 'pomodoro-skip').handler!()
    await settle()
    expect(calls.at(-1)?.channel).toBe('skip')
    const resetAction = action(c, 'pomodoro-reset')
    expect(resetAction.key).toBeUndefined() // Ctrl+K only
    expect(resetAction.activeOn?.()).toBe(true)
    resetAction.handler!()
    await settle()
    expect(calls.at(-1)?.channel).toBe('reset')
  })

  it('reset is inactive on a fresh idle timer', () => {
    expect(action(c, 'pomodoro-reset').activeOn?.()).toBe(false)
  })

  it('reloads in the background so session changes made elsewhere show up', async () => {
    const before = calls.filter((x) => x.channel === 'state').length
    await vi.advanceTimersByTimeAsync(RELOAD_MS)
    expect(calls.filter((x) => x.channel === 'state').length).toBeGreaterThan(before)
  })

  it('formats history rows newest first with exact lengths', async () => {
    const at = new Date(2026, 10, 15, 9, 5).getTime()
    server = {
      ...server,
      history: [
        { phase: 'shortBreak', task: '', ms: 65_000, endedAt: at, skipped: true },
        { phase: 'work', task: 'write', ms: 25 * MIN, endedAt: at - MIN, skipped: false },
      ],
    }
    await c.load()
    expect(c.historyRows).toEqual([
      { label: '09:05 · Short break', value: '1m 5s · skipped' },
      { label: '09:04 · Focus', value: '25m · write' },
    ])
  })

  it('has no history rows for a fresh timer', () => {
    expect(c.historyRows).toEqual([])
  })
})
