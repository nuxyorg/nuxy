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
import type { ElevateStatus, ShellAction } from '@nuxyorg/core'
import { AdminSessionController } from '../controller.ts'
import enLocale from '../locales/en.json'

const enTranslations = flattenTranslations(enLocale)
const NOW = new Date(2026, 10, 28, 10, 0).getTime()
const MIN = 60_000

let server: ElevateStatus
let calls: Array<{ channel: string; payload: any }>
let failStart: string | null

const omni = () => window.core!.shell!.controlOmniBar as ReturnType<typeof vi.fn>
const all = (c: AdminSessionController): ShellAction[] => flattenShellActions(c.getKeyActions())
const action = (c: AdminSessionController, id: string) => {
  const a = all(c).find((x) => x.id === id)
  if (!a) throw new Error(`no action ${id}`)
  return a
}
const settle = () => vi.advanceTimersByTimeAsync(0)
const inactive = (): ElevateStatus => ({ active: false, startedAt: null, expiresAt: null })

describe('AdminSessionController', () => {
  let c: AdminSessionController

  beforeEach(async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    server = inactive()
    calls = []
    failStart = null
    omni().mockReset()
    ;(window.UI as any) = { toast: vi.fn() }
    const ipcInvoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    ipcInvoke.mockImplementation(async (_ext: string, channel: string, payload?: any) => {
      if (channel === 'getExtensionTranslations') {
        return { success: true, data: { locale: 'en', dir: 'ltr', translations: enTranslations } }
      }
      calls.push({ channel, payload })
      if (channel === 'start') {
        if (failStart) return { success: false, error: failStart }
        const m = payload?.minutes ?? 15
        server = { active: true, startedAt: Date.now(), expiresAt: Date.now() + m * MIN }
      }
      if (channel === 'stop') server = inactive()
      return { success: true, data: { session: server, defaultMinutes: 15 } }
    })
    c = new AdminSessionController(() => {})
    c.connect()
    await settle()
  })

  afterEach(() => {
    c.disconnect()
    vi.useRealTimers()
  })

  it('loads an inactive session and offers the default length', () => {
    expect(c.state.session?.active).toBe(false)
    expect(c.minutes).toBe(15)
    expect(action(c, 'admin-session-primary').label).toBe('Unlock for 15 min')
    expect(action(c, 'admin-session-stop').activeOn!()).toBe(false)
  })

  it('typed minutes change the length; junk disables Enter', () => {
    c.setQuery('30')
    expect(c.minutes).toBe(30)
    expect(action(c, 'admin-session-primary').label).toBe('Unlock for 30 min')
    c.setQuery('lots')
    expect(c.minutes).toBeNull()
    expect(action(c, 'admin-session-primary').activeOn!()).toBe(false)
  })

  it('Enter starts the session with the typed minutes and clears the omnibar', async () => {
    c.setQuery('5')
    action(c, 'admin-session-primary').handler!()
    await settle()
    expect(calls.at(-1)).toEqual({ channel: 'start', payload: { minutes: 5 } })
    expect(omni()).toHaveBeenCalledWith({ type: 'set', value: '' })
    expect(c.state.session?.active).toBe(true)
  })

  it('counts down while open and shows the time left', async () => {
    action(c, 'admin-session-primary').handler!()
    await settle()
    expect(c.clock).toBe('15:00')
    await vi.advanceTimersByTimeAsync(5 * MIN)
    expect(c.clock).toBe('10:00')
    expect(c.percent).toBe(67)
  })

  it('Enter while open sets a new length (no second password)', async () => {
    action(c, 'admin-session-primary').handler!()
    await settle()
    c.setQuery('60')
    expect(action(c, 'admin-session-primary').label).toBe('Set to 60 min')
    action(c, 'admin-session-primary').handler!()
    await settle()
    expect(calls.at(-1)).toEqual({ channel: 'start', payload: { minutes: 60 } })
  })

  it('Ctrl+D ends the session', async () => {
    action(c, 'admin-session-primary').handler!()
    await settle()
    const stop = action(c, 'admin-session-stop')
    expect(stop.key).toBe('d')
    expect(stop.modifiers).toEqual(['ctrl'])
    expect(stop.activeOn!()).toBe(true)
    stop.handler!()
    await settle()
    expect(calls.at(-1)?.channel).toBe('stop')
    expect(c.state.session?.active).toBe(false)
  })

  it('reloads when the countdown reaches zero', async () => {
    action(c, 'admin-session-primary').handler!()
    await settle()
    server = inactive()
    await vi.advanceTimersByTimeAsync(15 * MIN + 2000)
    expect(c.state.session?.active).toBe(false)
  })

  it('↑↓ step through common lengths and write them into the omnibar', () => {
    const up = action(c, 'admin-session-step-up')
    expect(up.key).toBe('ArrowUp')
    expect(up.hint).toBe('↑↓')
    up.handler!()
    expect(omni()).toHaveBeenLastCalledWith({ type: 'set', value: '20' })
    expect(c.minutes).toBe(20)
    action(c, 'admin-session-step-down').handler!()
    action(c, 'admin-session-step-down').handler!()
    expect(c.minutes).toBe(10)
    c.setQuery('7')
    action(c, 'admin-session-step-up').handler!()
    expect(c.minutes).toBe(10)
    c.setQuery('1')
    expect(action(c, 'admin-session-step-down').activeOn!()).toBe(false)
    c.setQuery('240')
    expect(action(c, 'admin-session-step-up').activeOn!()).toBe(false)
  })

  it('previews the length and end time while locked', () => {
    expect(c.clock).toBe('15:00')
    expect(c.endsAt).toBe('10:15')
    c.setQuery('1h')
    expect(c.clock).toBe('1:00:00')
    expect(c.endsAt).toBe('11:00')
    c.setQuery('junk')
    expect(c.clock).toBe('--:--')
  })

  it('shows a start error as a toast', async () => {
    failStart = 'The password prompt was closed'
    action(c, 'admin-session-primary').handler!()
    await settle()
    expect(window.UI!.toast).toHaveBeenCalledWith('The password prompt was closed', {
      type: 'error',
    })
    expect(c.state.session?.active).toBe(false)
  })
})
