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
import { PortFinderController } from '../controller.ts'
import { deeplinkQuery } from '../utils/deeplink.ts'
import { buildRows, filterRows } from '../utils/rows.ts'
import { parseSs } from '../utils/parse-ss.ts'
import { parseCmdline, parsePasswd, parsePs } from '../utils/parse-ps.ts'
import { parseDockerPs } from '../utils/containers.ts'
import { parseQuery } from '../utils/query.ts'
import type { ListResult, StopResult } from '../types.ts'
import enLocale from '../locales/en.json'
import { CMDLINES, DOCKER_PS, PASSWD, PS_OUTPUT, SS_OUTPUT } from './fixtures.ts'

const enTranslations = flattenTranslations(enLocale)

const ROWS = buildRows(
  {
    sockets: parseSs(SS_OUTPUT),
    ps: parsePs(PS_OUTPUT),
    cmdlines: new Map(
      Object.entries(CMDLINES).map(([pid, raw]) => [Number(pid), parseCmdline(raw)])
    ),
    users: parsePasswd(PASSWD),
    containers: parseDockerPs(DOCKER_PS),
    cgroups: new Map(),
  },
  { selfPid: 5000, selfUid: 1000, pkexec: '/usr/bin/pkexec', groupByProcess: true }
)

function listFor(query: string): ListResult {
  const filter = parseQuery(query)
  return {
    filter,
    rows: filterRows(ROWS, filter, { showUdp: false }),
    free: filter.type === 'free' ? { from: filter.from, port: 3002, taken: [3000, 3001] } : null,
    missing: [],
    refreshMs: 2000,
  }
}

let calls: Array<{ channel: string; payload: any }>
let stopReply: StopResult
let clipboard: ReturnType<typeof vi.fn>

const all = (c: PortFinderController): ShellAction[] => flattenShellActions(c.getKeyActions())
const action = (c: PortFinderController, id: string) => {
  const a = all(c).find((x) => x.id === id)
  if (!a) throw new Error(`no action ${id}`)
  return a
}
const settle = () => vi.advanceTimersByTimeAsync(0)
const channels = () => calls.map((c) => c.channel)

describe('PortFinderController', () => {
  let c: PortFinderController

  beforeEach(async () => {
    vi.useFakeTimers()
    calls = []
    stopReply = { outcome: 'stopped', display: 'kill -TERM -- -9100' }
    clipboard = vi.fn(async () => {})
    Object.defineProperty(globalThis.navigator, 'clipboard', {
      value: { writeText: clipboard },
      configurable: true,
    })
    const ipcInvoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    ipcInvoke.mockImplementation(async (_ext: string, channel: string, payload: any) => {
      if (channel === 'getExtensionTranslations') {
        return { success: true, data: { locale: 'en', dir: 'ltr', translations: enTranslations } }
      }
      calls.push({ channel, payload })
      if (channel === 'list') return { success: true, data: listFor(payload?.query ?? '') }
      if (channel === 'details')
        return { success: true, data: { pid: payload.pid, cwd: '/home/user/app', connections: 2 } }
      if (channel === 'stop') return { success: true, data: stopReply }
      return { success: true, data: { ok: true } }
    })
    c = new PortFinderController(() => {})
    c.connect()
    await settle()
  })

  afterEach(() => {
    c.disconnect()
    vi.useRealTimers()
  })

  it('loads the list; ↓ selects the first row and loads its details', async () => {
    expect(channels()[0]).toBe('list')
    expect(c.rows.length).toBeGreaterThan(0)
    expect(c.selected).toBeNull() // list focus rule: the omnibar has focus
    expect(channels()).not.toContain('details')
    c.move(1)
    await settle()
    expect(c.selected?.key).toBe(c.rows[0].key)
    expect(window.core!.shell!.controlOmniBar).toHaveBeenLastCalledWith('hide')
    expect(channels()).toContain('details')
    c.move(-1)
    expect(c.selected).toBeNull()
    expect(window.core!.shell!.controlOmniBar).toHaveBeenLastCalledWith('show')
  })

  it('refreshes on the refresh interval while open, and stops when closed', async () => {
    const before = channels().filter((x) => x === 'list').length
    await vi.advanceTimersByTimeAsync(2000)
    expect(channels().filter((x) => x === 'list').length).toBe(before + 1)
    c.disconnect()
    await vi.advanceTimersByTimeAsync(10000)
    expect(channels().filter((x) => x === 'list').length).toBe(before + 1)
  })

  it('a query reloads the list', async () => {
    c.setQuery(':5173')
    await settle()
    expect(calls.at(-1)).toEqual({ channel: 'list', payload: { query: ':5173' } })
    expect(c.rows.map((r) => r.key)).toEqual(['pid:9120'])
    expect(c.rowTitle(c.rows[0])).toBe('5173 · node')
    expect(c.rowMeta(c.rows[0])).toContain('PID 9120')
  })

  it('hold Del stops the selected row; Shift+Del forces', async () => {
    c.setQuery(':5173')
    await settle()
    c.move(1)
    const stopAction = action(c, 'pf-stop')
    expect(stopAction.trigger).toBe('hold')
    expect(stopAction.key).toBe('Delete')
    stopAction.handler!()
    await settle()
    expect(calls.find((x) => x.channel === 'stop')?.payload).toEqual({
      key: 'pid:9120',
      force: false,
      elevate: false,
    })
    const force = action(c, 'pf-force-stop')
    expect(force.trigger).toBe('hold')
    expect(force.modifiers).toEqual(['shift'])
    force.handler!()
    await settle()
    expect(calls.filter((x) => x.channel === 'stop').at(-1)?.payload.force).toBe(true)
  })

  it('stop actions are disabled for protected rows', async () => {
    c.setQuery('coolercontrol')
    await settle()
    expect(action(c, 'pf-stop').activeOn!()).toBe(false) // nothing selected yet
    c.move(1)
    expect(action(c, 'pf-stop').activeOn!()).toBe(true)
    // UDP wireguard socket with no owner: blocked.
    c.setQuery('udp 51820')
    await settle()
    c.move(1)
    expect(c.selected?.blocked).toBe('unknown-owner')
    expect(action(c, 'pf-stop').activeOn!()).toBe(false)
    expect(action(c, 'pf-force-stop').activeOn!()).toBe(false)
    expect(c.blockedText(c.selected!)).toBe(enLocale.blocked['unknown-owner'])
  })

  it('after EPERM the next stop retries through pkexec', async () => {
    c.setQuery(':8000')
    await settle()
    c.move(1)
    stopReply = { outcome: 'permission', display: 'kill -TERM -- -9200' }
    action(c, 'pf-stop').handler!()
    await settle()
    expect(c.statusText(c.selected!)).toBe(enLocale.status.permission)
    stopReply = { outcome: 'stopped', display: 'pkexec kill -TERM 9200' }
    action(c, 'pf-stop').handler!()
    await settle()
    expect(calls.filter((x) => x.channel === 'stop').at(-1)?.payload.elevate).toBe(true)
  })

  it('names the supervisor when the port comes back', async () => {
    c.setQuery(':48010')
    await settle()
    c.move(1)
    stopReply = { outcome: 'still-listening', display: 'x', by: 'sunshine.service' }
    action(c, 'pf-stop').handler!()
    await settle()
    expect(c.statusText(c.selected!)).toContain('sunshine.service')
  })

  it('Enter opens the port in the browser; on a free result it copies the port', async () => {
    c.setQuery(':5173')
    await settle()
    action(c, 'pf-enter').handler!()
    await settle()
    expect(calls.at(-1)).toEqual({ channel: 'openPort', payload: { port: 5173 } })
    c.setQuery('free')
    await settle()
    expect(c.freeText).toBe('3002 is free (3000, 3001 in use)')
    action(c, 'pf-enter').handler!()
    await settle()
    expect(clipboard).toHaveBeenCalledWith('3002')
  })

  it('copies the PID and the masked command line; opens the working directory', async () => {
    c.setQuery('pid 52207')
    await settle()
    c.move(1)
    action(c, 'pf-copy-pid').handler!()
    action(c, 'pf-copy-cmd').handler!()
    await settle()
    expect(clipboard).toHaveBeenCalledWith('52207')
    expect(clipboard).toHaveBeenCalledWith('python3 -m app --api-key=***')
    action(c, 'pf-open-dir').handler!()
    await settle()
    expect(calls.at(-1)).toEqual({ channel: 'openDir', payload: { pid: 52207 } })
  })

  it('Ctrl+R refreshes; arrows move the selection', async () => {
    const n = channels().filter((x) => x === 'list').length
    action(c, 'pf-refresh').handler!()
    await settle()
    expect(channels().filter((x) => x === 'list').length).toBe(n + 1)
    const nav = c.getKeyActions().find((a) => a.id === 'pf-nav')!
    const first = c.selected?.key
    c.move(1)
    expect(c.selected?.key).not.toBe(first)
    c.move(-1)
    expect(c.selected?.key).toBe(first)
    expect(nav.activeOn!()).toBe(true)
  })

  it('→ enters an overflowing detail panel; ↑↓ scroll it, ← returns, another row resets', async () => {
    c.detailPanel.setEl({
      scrollHeight: 900,
      clientHeight: 200,
      scrollTop: 0,
    } as unknown as HTMLElement)
    c.move(1)
    await settle()
    const focus = action(c, 'pf-focus-detail-arrow')
    expect(focus.activeOn!()).toBe(true)
    focus.handler!()
    expect(c.state.detailFocused).toBe(true)
    expect(action(c, 'pf-nav-pos').activeOn!()).toBe(false)
    expect(action(c, 'pf-scroll-pos').activeOn!()).toBe(true)
    action(c, 'pf-blur-detail').handler!()
    expect(c.state.detailFocused).toBe(false)
    focus.handler!()
    c.move(1)
    expect(c.state.detailFocused).toBe(false)
  })

  it('a deeplink only fills the query', async () => {
    const control = window.core!.shell!.controlOmniBar as ReturnType<typeof vi.fn>
    control.mockClear()
    c.applyDeeplink('3000')
    expect(control).toHaveBeenCalledWith({ type: 'set', value: ':3000' })
    c.applyDeeplink('kill/1')
    expect(control).toHaveBeenCalledTimes(1)
    await settle()
    expect(channels()).not.toContain('stop')
  })
})

describe('deeplinkQuery', () => {
  it('accepts a port only', () => {
    expect(deeplinkQuery('3000')).toBe(':3000')
    expect(deeplinkQuery('/8080/')).toBe(':8080')
    expect(deeplinkQuery('0')).toBeNull()
    expect(deeplinkQuery('99999')).toBeNull()
    expect(deeplinkQuery('node')).toBeNull()
    expect(deeplinkQuery('')).toBeNull()
  })
})
