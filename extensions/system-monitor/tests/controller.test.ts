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
import { SystemMonitorController } from '../controller.ts'
import type { SnapshotPayload, StopResult } from '../types.ts'
import enLocale from '../locales/en.json'
import { makeView } from './view-fixture.ts'

const enTranslations = flattenTranslations(enLocale)

let calls: Array<{ channel: string; payload: any }>
let stopReply: StopResult
let clipboard: ReturnType<typeof vi.fn>

const all = (c: SystemMonitorController): ShellAction[] => flattenShellActions(c.getKeyActions())
const action = (c: SystemMonitorController, id: string) => {
  const a = all(c).find((x) => x.id === id)
  if (!a) throw new Error(`no action ${id}`)
  return a
}
const settle = () => vi.advanceTimersByTimeAsync(0)
const snapshots = () => calls.filter((c) => c.channel === 'snapshot')
const lastPayload = (): SnapshotPayload => snapshots().at(-1)!.payload

describe('SystemMonitorController', () => {
  it('list focus rule: nothing is selected until ↓; ↑ on the first row gives focus back', async () => {
    expect(c.state.selectedIndex).toBe(-1)
    expect(action(c, 'sm-pause').activeOn!()).toBe(false)
    expect(action(c, 'sm-stop').activeOn!()).toBe(false)
    action(c, 'sm-nav-pos').handler!()
    expect(window.core!.shell!.controlOmniBar).toHaveBeenLastCalledWith('hide')
    expect(c.selected?.key).toBe('app:firefox')
    expect(action(c, 'sm-pause').activeOn!()).toBe(true)
    action(c, 'sm-nav-neg').handler!()
    expect(c.state.selectedIndex).toBe(-1)
    expect(window.core!.shell!.controlOmniBar).toHaveBeenLastCalledWith('show')
  })

  let c: SystemMonitorController

  beforeEach(async () => {
    vi.useFakeTimers()
    calls = []
    stopReply = { outcome: 'stopped', display: 'systemctl --user stop x.scope' }
    clipboard = vi.fn(async () => {})
    Object.defineProperty(globalThis.navigator, 'clipboard', {
      value: { writeText: clipboard },
      configurable: true,
    })
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
    const ipcInvoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    ipcInvoke.mockImplementation(async (_ext: string, channel: string, payload: any) => {
      if (channel === 'getExtensionTranslations') {
        return { success: true, data: { locale: 'en', dir: 'ltr', translations: enTranslations } }
      }
      calls.push({ channel, payload })
      if (channel === 'snapshot') {
        return {
          success: true,
          data: makeView(
            { sort: payload.sort, groupByApp: payload.groupByApp ?? true },
            payload.expanded ?? []
          ),
        }
      }
      if (channel === 'stopProcess') return { success: true, data: stopReply }
      return { success: true, data: { ok: true } }
    })
    c = new SystemMonitorController(() => {})
    c.connect()
    await settle()
  })

  afterEach(() => {
    c.disconnect()
    vi.useRealTimers()
  })

  it('starts a session, then takes the first snapshot', () => {
    expect(calls.map((x) => x.channel).slice(0, 2)).toEqual(['start', 'snapshot'])
    expect(c.items.map((i) => i.key)).toEqual(['app:firefox', 'app:nuxy-desktop'])
  })

  it('polls at the sampling interval while open and visible', async () => {
    await vi.advanceTimersByTimeAsync(1000)
    expect(snapshots()).toHaveLength(2)
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    await vi.advanceTimersByTimeAsync(3000)
    expect(snapshots()).toHaveLength(2)
  })

  it('leaves no timer after disconnect and ends the backend session', async () => {
    c.disconnect()
    expect(vi.getTimerCount()).toBe(0)
    await settle()
    expect(calls.at(-1)?.channel).toBe('stop')
    await vi.advanceTimersByTimeAsync(5000)
    expect(snapshots()).toHaveLength(1)
  })

  it('Space pauses and resumes sampling', async () => {
    const pause = action(c, 'sm-pause')
    expect(pause.key).toBe(' ')
    pause.handler!()
    expect(c.state.paused).toBe(true)
    await vi.advanceTimersByTimeAsync(5000)
    expect(snapshots()).toHaveLength(1)
    action(c, 'sm-pause').handler!()
    await settle()
    expect(snapshots()).toHaveLength(2)
  })

  it('Space is left to the omnibar while a query is typed', async () => {
    c.setQuery('fire')
    await settle()
    expect(action(c, 'sm-pause').activeOn!()).toBe(false)
  })

  it('sorts by memory first (steadier than CPU); Tab cycles memory → CPU → IO', async () => {
    expect(snapshots()[0].payload.sort).toBe('memory')
    const tab = action(c, 'sm-sort')
    expect(tab.key).toBe('Tab')
    tab.handler!()
    await settle()
    expect(lastPayload().sort).toBe('cpu')
    action(c, 'sm-sort').handler!()
    await settle()
    expect(lastPayload().sort).toBe('io')
    action(c, 'sm-sort').handler!()
    await settle()
    expect(lastPayload().sort).toBe('memory')
  })

  it('Ctrl+G toggles grouping', async () => {
    const g = action(c, 'sm-group')
    expect(g.key).toBe('g')
    expect(g.modifiers).toEqual(['ctrl'])
    g.handler!()
    await settle()
    expect(lastPayload().groupByApp).toBe(false)
  })

  it('→ expands the selected app and lists its processes, ← collapses it', async () => {
    expect(action(c, 'sm-expand-right').activeOn!()).toBe(false) // nothing selected yet
    c.move(1) // ↓ from the omnibar: the first row
    const expand = action(c, 'sm-expand-right')
    expand.handler!()
    await settle()
    expect(lastPayload().expanded).toEqual(['app:firefox'])
    expect(c.items.map((i) => i.key)).toEqual([
      'app:firefox',
      'p:1001',
      'p:1000',
      'app:nuxy-desktop',
    ])
    c.move(1)
    expect(c.selected?.key).toBe('p:1001')
    action(c, 'sm-expand-left').handler!()
    await settle()
    expect(lastPayload().expanded).toEqual([])
    expect(c.selected?.key).toBe('app:firefox')
  })

  it('hold Del stops the selected app as a whole; on a process row, that process', async () => {
    c.move(1)
    const stop = action(c, 'sm-stop')
    expect(stop.trigger).toBe('hold')
    expect(stop.key).toBe('Delete')
    stop.handler!()
    await settle()
    expect(calls.find((x) => x.channel === 'stopProcess')?.payload).toEqual({
      target: { kind: 'group', key: 'app:firefox' },
      force: false,
    })
    action(c, 'sm-expand-right').handler!()
    await settle()
    c.move(1)
    const force = action(c, 'sm-force-stop')
    expect(force.trigger).toBe('hold')
    expect(force.modifiers).toEqual(['shift'])
    force.handler!()
    await settle()
    expect(calls.filter((x) => x.channel === 'stopProcess').at(-1)?.payload).toEqual({
      target: { kind: 'process', pid: 1001 },
      force: true,
    })
  })

  it('stop actions are off for a protected app, and say why', async () => {
    c.move(1)
    c.move(1)
    expect(c.selected?.key).toBe('app:nuxy-desktop')
    expect(action(c, 'sm-stop').activeOn!()).toBe(false)
    expect(c.blockedText(c.selected!)).toBe(enLocale.blocked.self)
  })

  it('Ctrl+C copies the PIDs of an app', async () => {
    c.move(1)
    action(c, 'sm-copy').handler!()
    await settle()
    expect(clipboard).toHaveBeenCalledWith('1000 1001')
  })

  it('a query is sent with the next snapshot', async () => {
    c.setQuery('fire')
    await settle()
    expect(lastPayload().query).toBe('fire')
  })

  it('IO with no busy disk and no visible reader: the wait is elsewhere', async () => {
    const v = makeView()
    c.store.setState({
      view: {
        ...v,
        verdict: {
          ...v.verdict,
          kind: 'io',
          pct: 85,
          culprit: null,
          systemIo: true,
          disk: { name: 'nvme0n1', busyPct: 1 },
        },
      },
    })
    expect(c.verdictTitle).toBe('Disk is the bottleneck: tasks waited 85 % of the last 10 s.')
    expect(c.verdictDetail).toBe(enLocale.verdict.stalled)
    c.store.setState({
      view: {
        ...v,
        verdict: {
          ...v.verdict,
          kind: 'io',
          systemIo: false,
          culprit: { ...v.verdict.culprit!, name: 'rsync', ioBps: null, waiting: 2 },
        },
      },
    })
    expect(c.verdictDetail).toBe('Waiting on I/O: rsync (2 processes)')
  })

  it('starts minimal; Ctrl+D toggles the detailed view without a new sample', async () => {
    expect(c.detailed).toBe(false)
    const d = action(c, 'sm-view')
    expect(d.key).toBe('d')
    expect(d.modifiers).toEqual(['ctrl'])
    expect(d.label).toBe(enLocale.actions.detailed)
    const before = snapshots().length
    d.handler!()
    expect(c.detailed).toBe(true)
    expect(snapshots()).toHaveLength(before)
    expect(action(c, 'sm-view').label).toBe(enLocale.actions.minimal)
  })

  it('the detailedView setting picks the starting view', async () => {
    c.store.setState({ view: makeView({ detailedView: true }) })
    expect(c.detailed).toBe(true)
    action(c, 'sm-view').handler!()
    expect(c.detailed).toBe(false)
  })

  it('table columns: minimal is name, CPU, memory, disk; detailed adds the PID', () => {
    expect(c.columns.map((x) => x.id)).toEqual(['name', 'cpu', 'memory', 'io'])
    action(c, 'sm-view').handler!()
    expect(c.columns.map((x) => x.id)).toEqual(['name', 'pid', 'cpu', 'memory', 'io'])
  })

  it('section of each row, for the section headers', () => {
    expect(c.sectionOf(c.items[0])).toBe('apps')
  })

  it('column headers carry the system totals and mark the sorted column', () => {
    const byId = Object.fromEntries(c.columns.map((x) => [x.id, x]))
    expect(byId.cpu).toMatchObject({ label: 'CPU', total: '25 %', sorted: false })
    expect(byId.memory).toMatchObject({ total: '38 %', sorted: true })
    expect(byId.io).toMatchObject({ label: enLocale.column.io, total: '1.0 MB/s' })
    expect(byId.name.total).toBeNull()
  })

  it('cells: an app row shows its process count; a process row its PID and user', async () => {
    action(c, 'sm-view').handler!()
    const [firefox] = c.items
    expect(c.cells(firefox)).toEqual({
      name: 'Firefox (2)',
      pid: '',
      cpu: '170 %',
      memory: '100 MB',
      io: '—',
    })
    c.move(1)
    action(c, 'sm-expand-right').handler!()
    await settle()
    expect(c.cells(c.items[1])).toEqual({
      name: 'proc1001',
      pid: '1001',
      cpu: '150 %',
      memory: '10.0 MB',
      io: '—',
    })
  })

  it('a single-process app shows its PID', () => {
    action(c, 'sm-view').handler!()
    const nuxy = c.items[1]
    expect(c.cells(nuxy).name).toBe('Nuxy')
    expect(c.cells(nuxy).pid).toBe('4000')
  })

  it('writes the verdict as one sentence with its culprit', () => {
    expect(c.verdictTitle).toBe('CPU is the bottleneck: tasks waited 62 % of the last 10 s.')
    expect(c.verdictDetail).toBe('Top: Firefox, 170 % CPU')
  })
})
