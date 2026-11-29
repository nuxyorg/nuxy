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
      openTool: vi.fn(),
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
import { NetworkDoctorController, POLL_MS } from '../controller.ts'
import type { CheckResult, RunSnapshot, StatusResult } from '../types.ts'
import { diagnose } from '../utils/diagnose.ts'
import { scoreResults } from '../utils/score.ts'
import { healthyResults, onWifi, patch } from './helpers.ts'
import enLocale from '../locales/en.json'

const enTranslations = flattenTranslations(enLocale)
const AT = new Date(2026, 10, 24, 9, 5).getTime()

let server: StatusResult
let calls: Array<{ channel: string; payload: unknown }>

const running = (results: CheckResult[] = []): RunSnapshot => ({
  status: 'running',
  results,
  verdict: null,
  score: null,
  startedAt: AT,
  finishedAt: null,
  error: null,
})
const done = (results: CheckResult[]): RunSnapshot => ({
  status: 'done',
  results,
  verdict: diagnose(results),
  score: scoreResults(results),
  startedAt: AT,
  finishedAt: AT + 5000,
  error: null,
})

const all = (c: NetworkDoctorController): ShellAction[] => flattenShellActions(c.getKeyActions())
const action = (c: NetworkDoctorController, id: string) => {
  const a = all(c).find((x) => x.id === id)
  if (!a) throw new Error(`no action ${id}`)
  return a
}
const settle = () => vi.advanceTimersByTimeAsync(0)
const channels = () => calls.map((c) => c.channel)

describe('NetworkDoctorController', () => {
  let c: NetworkDoctorController
  let clipboard: ReturnType<typeof vi.fn>
  let openTool: ReturnType<typeof vi.fn>

  async function open(state: Partial<StatusResult>): Promise<void> {
    c.disconnect()
    server = { run: null, history: [], maskAddresses: true, ...state }
    calls = []
    c = new NetworkDoctorController(() => {})
    c.connect()
    await settle()
  }

  beforeEach(async () => {
    vi.useFakeTimers()
    vi.setSystemTime(AT)
    server = { run: null, history: [], maskAddresses: true }
    calls = []
    clipboard = vi.fn(async () => {})
    Object.defineProperty(globalThis.navigator, 'clipboard', {
      value: { writeText: clipboard },
      configurable: true,
    })
    openTool = window.core!.shell!.openTool as ReturnType<typeof vi.fn>
    openTool.mockClear()
    const ipcInvoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    ipcInvoke.mockImplementation(async (_ext: string, channel: string, payload: unknown) => {
      if (channel === 'getExtensionTranslations') {
        return { success: true, data: { locale: 'en', dir: 'ltr', translations: enTranslations } }
      }
      calls.push({ channel, payload })
      if (channel === 'run') {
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
      if (channel === 'openPortal') return { success: true, data: true }
      return { success: true, data: server }
    })
    c = new NetworkDoctorController(() => {})
    c.connect()
    await settle()
  })

  afterEach(() => {
    c.disconnect()
    vi.useRealTimers()
  })

  it('opening the tool starts the checks at once', () => {
    expect(channels()).toEqual(['status', 'run'])
    expect(c.running).toBe(true)
    expect(c.stateLabel).toBe('Checking…')
    expect(c.verdictText).toBe('Checking the connection…')
    expect(action(c, 'network-doctor-again').label).toBe('Stop')
  })

  it('does not start a second run when one is already running', async () => {
    await open({ run: running() })
    expect(channels()).toEqual(['status'])
  })

  it('polls while running, fills rows as checks land, and stops polling when done', async () => {
    const partial = healthyResults().map((r, i) =>
      i < 6 ? r : { ...r, status: 'running' as const, details: {} }
    )
    server = { ...server, run: running(partial) }
    await vi.advanceTimersByTimeAsync(POLL_MS)
    expect(c.percent).toBe(50)
    expect(c.checkRows[0]).toMatchObject({ id: 'interface', status: 'pass' })
    expect(c.checkRows[11]).toMatchObject({ id: 'mtu', status: 'running', value: '' })
    server = { ...server, run: done(healthyResults()) }
    await vi.advanceTimersByTimeAsync(POLL_MS)
    expect(c.stateLabel).toBe('Done')
    const n = calls.length
    await vi.advanceTimersByTimeAsync(POLL_MS * 5)
    expect(calls.length).toBe(n)
  })

  it('a finished run shows the score, the grade and the verdict', async () => {
    await open({ run: done(healthyResults()) })
    expect(c.headline).toBe('100')
    expect(c.gradeLabel).toBe('Great')
    expect(c.percent).toBe(100)
    expect(c.verdictText).toBe('Everything looks healthy.')
    expect(c.adviceText).toBe('Ctrl+K → Speed Test measures how fast it is.')
  })

  it('formats one short value per check', async () => {
    let r = patch(healthyResults(), 'dnsPublic', {
      status: 'skipped',
      reason: 'missing',
      details: { missing: 'dig' },
    })
    r = patch(r, 'mtu', { status: 'warn', details: { payload: 1464, mtu: 1492 } })
    await open({ run: done(r) })
    const values = Object.fromEntries(c.checkRows.map((row) => [row.id, row.value]))
    expect(values).toEqual({
      interface: 'eno1 · 192.0.2.152',
      link: 'Ethernet · 1000 Mb/s',
      clock: 'Synchronised',
      vpn: 'Direct',
      gateway: '0.4 ms · 0 % loss',
      dnsSystem: '20 ms per lookup',
      dnsPublic: 'Needs dig',
      internet: '8.2 ms · 0 % loss',
      https: '80 ms',
      captive: 'None',
      ipv6: 'No IPv6 on this network',
      mtu: '1492 bytes',
    })
    expect(c.checkRows.map((row) => row.label)).toContain('System DNS')
  })

  it('names Wi-Fi, a router that ignores ping and failed lookups', async () => {
    let r = onWifi(healthyResults(), { ssid: 'Home', signal: 72, channel: 36 })
    r = patch(r, 'gateway', {
      reason: 'ignoresPing',
      details: { lossPct: 100, received: 0, medianMs: null },
    })
    r = patch(r, 'dnsSystem', { status: 'fail', details: { failures: 2, medianMs: 30 } })
    await open({ run: done(r) })
    const values = Object.fromEntries(c.checkRows.map((row) => [row.id, row.value]))
    expect(values.link).toBe('Home · 72 % · channel 36')
    expect(values.gateway).toBe('Router ignores ping')
    expect(values.dnsSystem).toBe('2 of 5 lookups failed')
  })

  it('fills in the verdict parameters (slow DNS names the public server)', async () => {
    const r = patch(healthyResults(), 'dnsSystem', { status: 'fail', details: { medianMs: 420 } })
    await open({ run: done(r) })
    expect(c.verdictText).toBe('Your DNS server is slow (420 ms per lookup, 1.1.1.1: 12 ms).')
  })

  it('opens on the summary; ↑↓ then walk the checks and show their details', async () => {
    await open({ run: done(healthyResults()) })
    const nav = all(c).filter((a) => a.id?.startsWith('network-doctor-navigate'))
    expect(nav.length).toBeGreaterThan(0)
    // List focus rule: no row is selected, the detail panel shows the summary.
    expect(c.state.selectedIndex).toBe(-1)
    expect(c.summarySelected).toBe(true)
    expect(c.selectedRow).toBeNull()
    expect(c.detailRows).toEqual([])
    c.move(1) // ↓ from the omnibar: the summary row
    expect(c.state.selectedIndex).toBe(0)
    expect(window.core!.shell!.controlOmniBar).toHaveBeenLastCalledWith('hide')
    c.move(1)
    expect(c.summarySelected).toBe(false)
    expect(c.selectedRow?.id).toBe('interface')
    c.move(1)
    c.move(1)
    c.move(-1)
    expect(c.selectedRow?.id).toBe('link')
    c.move(-1)
    const rows = c.detailRows
    expect(rows[0]).toEqual({ label: 'Status', value: 'OK' })
    expect(rows).toContainEqual({ label: 'IPv4 address', value: '192.0.2.152' })
    expect(rows).toContainEqual({ label: 'Default routes', value: '1' })
    expect(rows.at(-1)!.label).toBe('What it checks')
    c.move(-5)
    expect(c.summarySelected).toBe(true)
    expect(c.state.selectedIndex).toBe(-1) // back to the omnibar
    expect(window.core!.shell!.controlOmniBar).toHaveBeenLastCalledWith('show')
    c.move(1)
    c.move(50)
    expect(c.selectedRow?.id).toBe('mtu')
  })

  /** A right panel whose content is `content` px tall in a `view` px viewport. */
  const panel = (content: number, view = 200) =>
    ({ scrollHeight: content, clientHeight: view, scrollTop: 0 }) as unknown as HTMLElement

  it('Ctrl+R runs again, or stops a running check; Enter never runs', async () => {
    await open({ run: done(healthyResults()) })
    expect(
      all(c).some((a) => a.key === 'Enter' && !a.modifiers?.length && a.id?.includes('primary'))
    ).toBe(false)
    const again = action(c, 'network-doctor-again')
    expect(again.key).toBe('r')
    expect(again.modifiers).toEqual(['ctrl'])
    expect(again.label).toBe('Run again')
    again.handler!()
    await settle()
    expect(channels()).toContain('run')
    expect(action(c, 'network-doctor-again').label).toBe('Stop')
    action(c, 'network-doctor-again').handler!()
    await settle()
    expect(channels().at(-1)).toBe('cancel')
  })

  it('Enter and → focus the right panel only when it scrolls', async () => {
    await open({ run: done(healthyResults()) })
    const enter = () => action(c, 'network-doctor-focus-detail')
    const right = () => action(c, 'network-doctor-focus-detail-arrow')
    expect(enter().key).toBe('Enter')
    expect(right().key).toBe('ArrowRight')
    c.setDetailEl(panel(100))
    expect(enter().activeOn?.()).toBe(false)
    expect(right().activeOn?.()).toBe(false)
    c.setDetailEl(panel(800))
    expect(enter().activeOn?.()).toBe(true)
    enter().handler!()
    expect(c.state.detailFocused).toBe(true)
    expect(action(c, 'network-doctor-navigate-pos').activeOn?.()).toBe(false)
    expect(action(c, 'network-doctor-scroll-pos').activeOn?.()).toBe(true)
    expect(enter().activeOn?.()).toBe(false)
    action(c, 'network-doctor-blur-detail').handler!()
    expect(c.state.detailFocused).toBe(false)
    expect(action(c, 'network-doctor-navigate-pos').activeOn?.()).toBe(true)
  })

  it('Esc leaves the right panel; changing rows resets its scroll', async () => {
    await open({ run: done(healthyResults()) })
    const el = panel(800)
    c.setDetailEl(el)
    c.focusDetail()
    expect(action(c, 'network-doctor-escape').activeOn?.()).toBe(true)
    action(c, 'network-doctor-escape').handler!()
    expect(c.state.detailFocused).toBe(false)
    el.scrollTop = 300
    c.move(1)
    expect(el.scrollTop).toBe(0)
  })

  it('a panel that stops overflowing drops focus back to the list', async () => {
    await open({ run: done(healthyResults()) })
    const el = panel(800)
    c.setDetailEl(el)
    c.focusDetail()
    ;(el as unknown as { scrollHeight: number }).scrollHeight = 100
    c.syncDetailScroll()
    expect(c.state.detailFocused).toBe(false)
  })

  it('Ctrl+Enter opens the captive portal page through the backend', async () => {
    const r = patch(healthyResults(), 'captive', {
      status: 'fail',
      details: { status: 302, location: 'http://login.example.net/' },
    })
    await open({ run: done(r) })
    const step = action(c, 'network-doctor-next-step')
    expect(step.key).toBe('Enter')
    expect(step.modifiers).toEqual(['ctrl'])
    expect(step.label).toBe('Open sign-in page')
    step.handler!()
    await settle()
    expect(channels().at(-1)).toBe('openPortal')
    expect(action(c, 'network-doctor-again').activeOn?.()).toBe(true)
  })

  it('Ctrl+Enter copies a fix command, never runs it', async () => {
    let r = patch(healthyResults(), 'clock', { status: 'warn', details: { synced: false } })
    r = patch(r, 'https', { status: 'fail', details: { error: 'tls' } })
    await open({ run: done(r) })
    const step = action(c, 'network-doctor-next-step')
    expect(step.label).toBe('Copy command')
    step.handler!()
    await settle()
    expect(clipboard).toHaveBeenCalledWith('timedatectl set-ntp true')
    expect(channels()).not.toContain('run')
  })

  it('without a next step, Ctrl+Enter is not offered', async () => {
    await open({ run: done(healthyResults()) })
    expect(action(c, 'network-doctor-next-step').activeOn?.()).toBe(false)
  })

  it('Ctrl+C copies a masked report, Ctrl+Shift+C keeps the addresses', async () => {
    expect(action(c, 'network-doctor-copy').activeOn?.()).toBe(false)
    await open({ run: done(onWifi(healthyResults(), { ssid: 'Home:Net' })) })
    action(c, 'network-doctor-copy').handler!()
    await settle()
    const masked = clipboard.mock.calls.at(-1)![0] as string
    expect(masked).toMatch(/^Network Doctor · /)
    expect(masked).toContain('Verdict: Everything looks healthy.')
    expect(masked).toContain('Health: 100 / 100 (Great)')
    expect(masked).toContain('Router: OK · 0.4 ms · 0 % loss')
    expect(masked).not.toMatch(/192\.0\.2|02:00:5e|Home:Net/)
    const full = action(c, 'network-doctor-copy-full')
    expect(full.modifiers).toEqual(['ctrl', 'shift'])
    full.handler!()
    await settle()
    expect(clipboard.mock.calls.at(-1)![0]).toContain('192.0.2.152')
  })

  it('with masking turned off, Ctrl+C keeps the addresses', async () => {
    await open({ run: done(healthyResults()), maskAddresses: false })
    action(c, 'network-doctor-copy').handler!()
    await settle()
    expect(clipboard.mock.calls.at(-1)![0]).toContain('192.0.2.152')
  })

  it('Ctrl+K offers Speed Test and Wi-Fi networks', async () => {
    await open({ run: done(healthyResults()) })
    const speed = action(c, 'network-doctor-speed-test')
    expect(speed.showInMenu).toBe(true)
    speed.handler!()
    expect(openTool).toHaveBeenCalledWith('com.nuxy.speed-test', '')
    action(c, 'network-doctor-wifi').handler!()
    expect(openTool).toHaveBeenCalledWith('com.nuxy.quick-settings', '@wifi')
  })

  it('offers to install missing programs through the Package Manager', async () => {
    expect(action(c, 'network-doctor-install').showInMenu).toBe(false)
    let r = patch(healthyResults(), 'dnsPublic', {
      status: 'skipped',
      reason: 'missing',
      details: { missing: 'dig' },
    })
    r = patch(r, 'link', { status: 'skipped', reason: 'missing', details: { missing: 'nmcli' } })
    await open({ run: done(r) })
    const install = action(c, 'network-doctor-install')
    expect(install.showInMenu).toBe(true)
    expect(install.label).toBe('Install networkmanager, bind')
    install.handler!()
    expect(openTool).toHaveBeenCalledWith('com.nuxy.packages', 'networkmanager bind')
  })

  it('closing the tool cancels a running check', async () => {
    expect(c.running).toBe(true)
    c.disconnect()
    await settle()
    expect(channels().at(-1)).toBe('cancel')
  })

  it('lists earlier results and clears them with a hold', async () => {
    await open({
      run: done(healthyResults()),
      history: [
        { at: AT, score: { overall: 71, grade: 'good' }, rule: 'dnsSlow', params: { system: 200 } },
      ],
    })
    expect(c.historyRows).toHaveLength(1)
    expect(c.historyRows[0].label).toContain('09:05')
    expect(c.historyRows[0].value).toBe('71 · Your DNS server is slow (200 ms per lookup).')
    const clear = action(c, 'network-doctor-clear')
    expect(clear.trigger).toBe('hold')
    clear.handler!()
    await settle()
    expect(channels()).toContain('clearHistory')
  })

  it('puts earlier results on their own row after the checks', async () => {
    await open({
      run: done(healthyResults()),
      history: [
        { at: AT, score: { overall: 71, grade: 'good' }, rule: 'dnsSlow', params: { system: 200 } },
      ],
    })
    expect(c.hasHistoryRow).toBe(true)
    c.move(1)
    c.move(50)
    expect(c.historySelected).toBe(true)
    expect(c.summarySelected).toBe(false)
    expect(c.selectedRow).toBeNull()
    expect(c.historyCountLabel).toBe('1 run')
    c.move(-1)
    expect(c.selectedRow?.id).toBe('mtu')
  })

  it('has no history row when there are no earlier results', async () => {
    await open({ run: done(healthyResults()) })
    expect(c.hasHistoryRow).toBe(false)
    c.move(1)
    c.move(50)
    expect(c.historySelected).toBe(false)
    expect(c.selectedRow?.id).toBe('mtu')
  })

  it('shows a failed run as an error', async () => {
    await open({ run: { ...running(), status: 'error', error: 'boom' } })
    expect(c.stateLabel).toBe('Failed')
    expect(c.errorText).toBe('Network Doctor failed: boom')
  })
})
