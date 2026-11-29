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
  const mocked = (await hoisted).createNuxyCoreMock(actual as Record<string, unknown>)
  // Delete-hold handlers wait for keyup; resolve immediately in tests.
  return { ...mocked, waitForKeyRelease: vi.fn(async () => true) }
})

import { computeMenuActions, flattenTranslations, flattenShellActions } from '@nuxyorg/core'
import type { ShellAction } from '@nuxyorg/core'
import {
  QuickSettingsController,
  SCAN_POLL_MAX,
  SCAN_POLL_MS,
  TICK_MS,
  VOLUME_DEBOUNCE_MS,
} from '../controller.ts'
import type { QuickSettingsSnapshot } from '../types.ts'
import enLocale from '../locales/en.json'

const enTranslations = flattenTranslations(enLocale)

function makeSnapshot(): QuickSettingsSnapshot {
  return {
    toggles: [
      { id: 'wifi', on: true },
      { id: 'nightLight', on: false },
    ],
    power: [
      { name: 'balanced', active: false, degraded: null },
      { name: 'performance', active: true, degraded: null },
    ],
    audio: {
      sinks: [
        { id: 76, name: 'HDMI', volume: 0, muted: true, isDefault: false },
        { id: 79, name: 'TestPods', volume: 0.42, muted: false, isDefault: true },
      ],
      sources: [],
    },
    wifi: {
      device: 'wlan0',
      enabled: true,
      known: ['Nexus'],
      networks: [
        {
          ssid: 'Nexus',
          signal: 80,
          security: 'WPA2',
          channel: 36,
          frequency: 5180,
          inUse: true,
          known: true,
        },
        {
          ssid: 'EvAğı',
          signal: 70,
          security: 'WPA2',
          channel: 11,
          frequency: 2462,
          inUse: false,
          known: false,
        },
      ],
    },
    bluetooth: {
      powered: true,
      devices: [
        {
          mac: '00:11:22:33:44:01',
          name: 'TestPods',
          connected: true,
          paired: true,
          trusted: true,
          battery: null,
          icon: null,
        },
      ],
    },
    missing: [],
  }
}

let calls: Array<{ channel: string; payload: unknown }>
let snapshot: QuickSettingsSnapshot
let responses: Record<string, (payload: unknown) => unknown>

function actions(c: QuickSettingsController): ShellAction[] {
  return flattenShellActions(c.getKeyActions())
}

function active(c: QuickSettingsController, key: string, mods: string[] = []): ShellAction[] {
  return actions(c).filter(
    (a) =>
      a.key === key &&
      (a.modifiers ?? []).join() === mods.join() &&
      (a.activeOn ? a.activeOn() : true)
  )
}

async function flush(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve()
}

describe('QuickSettingsController', () => {
  let c: QuickSettingsController

  beforeEach(async () => {
    vi.useFakeTimers()
    calls = []
    snapshot = makeSnapshot()
    responses = {}
    const invoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    invoke.mockImplementation(async (_ext: string, channel: string, payload?: unknown) => {
      if (channel === 'getExtensionTranslations') {
        return { success: true, data: { locale: 'en', dir: 'ltr', translations: enTranslations } }
      }
      calls.push({ channel, payload })
      if (channel === 'state') return { success: true, data: structuredClone(snapshot) }
      const res = responses[channel]
      if (res) {
        try {
          return { success: true, data: res(payload) }
        } catch (err) {
          return { success: false, error: (err as Error).message }
        }
      }
      return { success: true, data: undefined }
    })
    ;(window as any).UI = { toast: vi.fn() }
    c = new QuickSettingsController(() => {})
    c.connect()
    await flush()
  })

  afterEach(() => {
    c.disconnect()
    vi.useRealTimers()
  })

  it('opens with the cached snapshot right away while the fresh one loads (no loading flash)', async () => {
    c.disconnect()
    const invoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    const original = invoke.getMockImplementation()!
    invoke.mockImplementation(async (ext: string, channel: string, payload?: unknown) => {
      if (channel === 'cached') return { success: true, data: structuredClone(snapshot) }
      if (channel === 'state') return new Promise(() => {}) // still reading the system
      return original(ext, channel, payload)
    })
    c = new QuickSettingsController(() => {})
    c.connect()
    await flush()
    expect(c.state.loading).toBe(false)
    expect(c.rows.length).toBeGreaterThan(5)
    invoke.mockImplementation(original)
  })

  it('a fresh snapshot is never replaced by a late cached one', async () => {
    c.disconnect()
    const invoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    const original = invoke.getMockImplementation()!
    let releaseCached: (v: unknown) => void = () => {}
    const stale = { ...structuredClone(snapshot), toggles: [] }
    invoke.mockImplementation(async (ext: string, channel: string, payload?: unknown) => {
      if (channel === 'cached') {
        return new Promise((r) => (releaseCached = () => r({ success: true, data: stale })))
      }
      return original(ext, channel, payload)
    })
    c = new QuickSettingsController(() => {})
    c.connect()
    await flush() // fresh state arrives first
    releaseCached(undefined)
    await flush()
    expect(c.state.snapshot?.toggles.length).toBeGreaterThan(0)
    invoke.mockImplementation(original)
  })

  it('loads with a Wi-Fi rescan, then refreshes every tick without one', async () => {
    expect(calls).toContainEqual({ channel: 'state', payload: { rescan: true } })
    expect(c.rows.length).toBeGreaterThan(5)
    calls = []
    await vi.advanceTimersByTimeAsync(TICK_MS)
    expect(calls).toContainEqual({ channel: 'state', payload: { rescan: false } })
  })

  it('stops ticking after disconnect', async () => {
    c.disconnect()
    calls = []
    await vi.advanceTimersByTimeAsync(TICK_MS * 3)
    expect(calls).toEqual([])
    c = new QuickSettingsController(() => {})
  })

  // Dashboard of makeSnapshot(): tiles [wifi(menu), power(menu), nightLight], sliders [output 79].

  it('an empty query shows the dashboard; free text switches to the filtered list', () => {
    expect(c.mode).toBe('dashboard')
    expect(c.dashboard.tiles.map((x) => x.key)).toEqual([
      'toggle:wifi',
      'power',
      'toggle:nightLight',
    ])
    expect(c.dashboard.sliders.map((x) => x.device.id)).toEqual([79])
    c.setQuery('nex')
    expect(c.mode).toBe('list')
    expect(c.rows.map((r) => r.key)).toEqual(['wifi:Nexus'])
  })

  it('a lone section token opens its menu; the Ctrl+K section menu sets tokens', () => {
    c.setQuery('@wifi')
    expect(c.mode).toBe('dashboard')
    // List focus rule: the omnibar keeps focus, no menu row is selected until ↓.
    expect(c.state.menu).toEqual({ id: 'wifi', index: -1 })
    expect(c.state.focus).toMatchObject({ zone: 'tiles', index: 0 })
    expect(c.menuItems.map((r) => r.key)).toEqual(['wifi:Nexus', 'wifi:EvAğı'])
    c.setQuery('@audio')
    expect(c.state.menu).toEqual({ id: 'output', index: -1 })
    expect(c.state.focus).toMatchObject({ zone: 'sliders', index: 0 })
    active(c, 'ArrowDown')[0].handler!()
    expect(c.state.menu?.index).toBe(0)
    expect(window.core!.shell!.controlOmniBar).toHaveBeenLastCalledWith('hide')
    active(c, 'ArrowUp')[0].handler!()
    expect(c.state.menu?.index).toBe(-1)
    expect(window.core!.shell!.controlOmniBar).toHaveBeenLastCalledWith('show')
    c.setQuery('@wifi nex')
    expect(c.mode).toBe('list')
    expect(c.state.menu).toBeNull()
    expect(c.rows.map((r) => r.key)).toEqual(['wifi:Nexus'])

    c.setQuery('@wifi')
    actions(c).find((a) => a.id === 'qs-section-audio')!.handler!()
    expect(window.core!.shell!.controlOmniBar).toHaveBeenCalledWith({
      type: 'set',
      value: '@wifi @audio',
    })
  })

  it('a token that arrives before the first snapshot opens its menu once it loads', async () => {
    c.disconnect()
    c = new QuickSettingsController(() => {})
    c.setQuery('@wifi') // omnibar "Wi-Fi networks" → qs:open → tool opens with "@wifi"
    expect(c.state.menu).toBeNull()
    c.connect()
    await flush()
    expect(c.state.menu?.id).toBe('wifi')
  })

  describe('VPN', () => {
    beforeEach(async () => {
      snapshot.vpn = [
        {
          name: 'wg0',
          uuid: 'u-wg',
          type: 'wireguard',
          active: false,
          managedBy: 'networkmanager',
        },
        {
          name: 'Office',
          uuid: 'u-office',
          type: 'vpn',
          active: false,
          managedBy: 'networkmanager',
        },
      ]
      await c.reload(false)
    })

    const focusVpn = (): void => {
      const index = c.dashboard.tiles.findIndex((x) => x.key === 'vpn')
      c.setFocus({ zone: 'tiles', index, col: index })
    }

    it('Space on the VPN tile connects the first profile, then disconnects the active ones', async () => {
      focusVpn()
      await active(c, ' ')[0].handler!()
      expect(calls).toContainEqual({ channel: 'vpn:up', payload: { uuid: 'u-wg' } })
      snapshot.vpn = snapshot.vpn!.map((v) => ({ ...v, active: true }))
      await c.reload(false)
      calls = []
      await active(c, ' ')[0].handler!()
      expect(calls.filter((x) => x.channel === 'vpn:down')).toEqual([
        { channel: 'vpn:down', payload: { uuid: 'u-wg' } },
        { channel: 'vpn:down', payload: { uuid: 'u-office' } },
      ])
    })

    it('Enter opens the VPN menu; Enter on a row connects it', async () => {
      focusVpn()
      await active(c, 'Enter')[0].handler!()
      expect(c.state.menu?.id).toBe('vpn')
      c.setMenuIndex(1)
      await active(c, 'Enter')[0].handler!()
      expect(calls).toContainEqual({ channel: 'vpn:up', payload: { uuid: 'u-office' } })
    })
  })

  describe('wg-quick tunnels (read-only; Ctrl+K asks for the password)', () => {
    const home = {
      name: 'home',
      uuid: 'wg-quick@home',
      type: 'wireguard' as const,
      active: true,
      managedBy: 'wg-quick' as const,
    }

    beforeEach(async () => {
      snapshot.vpn = [home]
      await c.reload(false)
    })

    const focusVpn = (): void => {
      const index = c.dashboard.tiles.findIndex((x) => x.key === 'vpn')
      c.setFocus({ zone: 'tiles', index, col: index })
    }

    it('shows the tunnel but Space / Enter never switch it', async () => {
      focusVpn()
      expect(active(c, ' ')).toEqual([])
      await active(c, 'Enter')[0].handler!() // opens the menu
      expect(c.state.menu?.id).toBe('vpn')
      expect(c.selectedRow?.key).toBe('vpn:wg-quick@home')
      expect(active(c, 'Enter')).toEqual([])
      expect(active(c, ' ')).toEqual([])
      expect(calls.some((x) => x.channel.startsWith('vpn:') || x.channel === 'tunnel:set')).toBe(
        false
      )
    })

    it('Ctrl+K offers Stop / Start, which asks the system for the password', async () => {
      responses['tunnel:set'] = () => ({ id: 1 })
      const stop = computeMenuActions(c.getKeyActions()).find((a) => a.id === 'qs-tunnel-home')!
      expect(stop.label).toBe('Stop home (asks for password)')
      expect(stop.key).toBeUndefined()
      await stop.handler!()
      expect(calls).toContainEqual({ channel: 'tunnel:set', payload: { name: 'home', on: false } })
    })

    it('a failed request (cancelled password dialog) toasts once', async () => {
      snapshot.tunnelOp = {
        id: 7,
        name: 'home',
        on: false,
        state: 'failed',
        error: 'Access denied',
      }
      await c.reload(false)
      await c.reload(false)
      const toasts = ((window as any).UI.toast as ReturnType<typeof vi.fn>).mock.calls.filter(
        (args: unknown[]) => String(args[0]).includes('Access denied')
      )
      expect(toasts).toHaveLength(1)
    })
  })

  it('Wi-Fi menu while the radio is off: Enter turns it on at once, then networks drop in', async () => {
    snapshot.toggles = snapshot.toggles.map((x) => (x.id === 'wifi' ? { ...x, on: false } : x))
    const networks = snapshot.wifi!.networks
    snapshot.wifi = { ...snapshot.wifi!, enabled: false, networks: [] }
    await c.reload(false)
    c.openMenu('wifi')
    expect(c.menuItems).toEqual([])
    const [enter] = active(c, 'Enter')
    expect(enter.label).toBe('Turn on')

    // The radio comes up, but NetworkManager has not scanned yet.
    snapshot.toggles = snapshot.toggles.map((x) => (x.id === 'wifi' ? { ...x, on: true } : x))
    snapshot.wifi = { ...snapshot.wifi!, enabled: true, networks: [] }
    calls = []
    const done = Promise.resolve(enter.handler!() as unknown)
    // Optimistic: on and searching before any command returns.
    expect(c.state.snapshot!.toggles.find((x) => x.id === 'wifi')!.on).toBe(true)
    expect(c.state.snapshot!.wifi!.enabled).toBe(true)
    expect(c.state.scanning).toBe('wifi')

    await flush()
    expect(calls).toContainEqual({ channel: 'toggle', payload: { id: 'wifi', on: true } })
    // Never the blocking `--rescan yes`.
    expect(calls).not.toContainEqual({ channel: 'state', payload: { rescan: true } })
    expect(c.state.scanning).toBe('wifi')

    snapshot.wifi = { ...snapshot.wifi!, networks }
    await vi.advanceTimersByTimeAsync(SCAN_POLL_MS)
    await done
    expect(c.menuItems.map((r) => r.key)).toEqual(['wifi:Nexus', 'wifi:EvAğı'])
    expect(c.state.scanning).toBeNull()
    expect(c.state.menu?.id).toBe('wifi')
  })

  it('stops searching after a while when no network shows up', async () => {
    snapshot.toggles = snapshot.toggles.map((x) => (x.id === 'wifi' ? { ...x, on: false } : x))
    snapshot.wifi = { ...snapshot.wifi!, enabled: false, networks: [] }
    await c.reload(false)
    c.openMenu('wifi')
    snapshot.toggles = snapshot.toggles.map((x) => (x.id === 'wifi' ? { ...x, on: true } : x))
    snapshot.wifi = { ...snapshot.wifi!, enabled: true }
    const done = Promise.resolve(active(c, 'Enter')[0].handler!() as unknown)
    await vi.advanceTimersByTimeAsync(SCAN_POLL_MS * (SCAN_POLL_MAX + 1))
    await done
    expect(c.state.scanning).toBeNull()
  })

  it('Space on a plain tile flips it at once (before the command returns)', () => {
    c.setFocus({ zone: 'tiles', index: 2, col: 0 }) // night light, off
    void active(c, ' ')[0].handler!()
    expect(c.dashboard.tiles[2].kind === 'toggle' && c.dashboard.tiles[2].toggle.on).toBe(true)
  })

  it('arrow keys move focus across tiles and down to the sliders', () => {
    expect(c.state.dashFocused).toBe(false) // the omnibar has focus, no tile is highlighted
    expect(active(c, 'ArrowRight')).toEqual([])
    active(c, 'ArrowDown')[0].handler!() // ↓ from the omnibar: the first tile
    expect(c.state.dashFocused).toBe(true)
    expect(window.core!.shell!.controlOmniBar).toHaveBeenLastCalledWith('hide')
    active(c, 'ArrowRight')[0].handler!()
    expect(c.state.focus).toMatchObject({ zone: 'tiles', index: 1 })
    active(c, 'ArrowDown')[0].handler!() // shorter second row: night light
    expect(c.state.focus).toMatchObject({ zone: 'tiles', index: 2 })
    active(c, 'ArrowDown')[0].handler!()
    expect(c.state.focus).toMatchObject({ zone: 'sliders', index: 0 })
    active(c, 'ArrowUp')[0].handler!()
    expect(c.state.focus).toMatchObject({ zone: 'tiles', index: 2 })
    active(c, 'ArrowUp')[0].handler!()
    active(c, 'ArrowUp')[0].handler!() // top row: back to the omnibar
    expect(c.state.dashFocused).toBe(false)
    expect(window.core!.shell!.controlOmniBar).toHaveBeenLastCalledWith('show')
  })

  it('Enter toggles a plain tile and reloads', async () => {
    c.setFocus({ zone: 'tiles', index: 2, col: 0 }) // night light
    await active(c, 'Enter')[0].handler!()
    expect(calls).toContainEqual({ channel: 'toggle', payload: { id: 'nightLight', on: true } })
    expect(calls.filter((x) => x.channel === 'state').length).toBeGreaterThan(1)
  })

  it('Enter on a menu tile expands it; Space toggles it instead', async () => {
    expect(active(c, 'Enter')).toEqual([]) // nothing focused yet
    active(c, 'ArrowDown')[0].handler!()
    await active(c, 'Enter')[0].handler!() // wifi tile
    expect(c.state.menu?.id).toBe('wifi')
    expect(calls.some((x) => x.channel === 'toggle')).toBe(false)
    c.closeMenu()
    await active(c, ' ')[0].handler!()
    expect(calls).toContainEqual({ channel: 'toggle', payload: { id: 'wifi', on: false } })
  })

  it('Space is not taken while free text is typed', () => {
    c.setQuery('x')
    expect(active(c, ' ')).toEqual([])
  })

  it('menu: arrows move inside it, Enter / Space act on its row, Escape closes it', async () => {
    c.openMenu('power')
    expect(c.state.menu).toEqual({ id: 'power', index: 1 }) // performance is active
    active(c, 'ArrowUp')[0].handler!()
    expect(c.state.menu?.index).toBe(0)
    await active(c, ' ')[0].handler!()
    expect(calls).toContainEqual({ channel: 'power:set', payload: { profile: 'balanced' } })
    active(c, 'Escape')[0].handler!()
    expect(c.state.menu).toBeNull()
    expect(c.state.focus).toMatchObject({ zone: 'tiles', index: 1 })
  })

  it('Escape on a menu opened by a token also clears the token', () => {
    c.setQuery('@wifi')
    active(c, 'Escape')[0].handler!()
    expect(c.state.menu).toBeNull()
    expect(window.core!.shell!.controlOmniBar).toHaveBeenCalledWith({ type: 'set', value: '' })
  })

  it('Ctrl+O opens the output device menu from anywhere on the dashboard', async () => {
    const [o] = active(c, 'o', ['ctrl'])
    expect(o).toBeTruthy()
    o.handler!()
    expect(c.state.menu).toEqual({ id: 'output', index: 1 })
    expect(c.state.focus).toMatchObject({ zone: 'sliders', index: 0 })
    active(c, 'ArrowUp')[0].handler!() // HDMI
    await active(c, 'Enter')[0].handler!()
    expect(calls).toContainEqual({ channel: 'audio:default', payload: { id: 76 } })
  })

  describe('Ctrl+Enter opens the GNOME Settings panel of what is focused', () => {
    const openCtrlEnter = async (): Promise<unknown> => {
      const [a] = active(c, 'Enter', ['ctrl'])
      expect(a).toBeTruthy()
      calls = []
      await a.handler!()
      return calls.find((x) => x.channel === 'openSettings')?.payload
    }

    it('on tiles: wifi → wifi, power → power, night light → display', async () => {
      c.setFocus({ zone: 'tiles', index: 0, col: 0 })
      expect(await openCtrlEnter()).toEqual({ page: 'wifi' })
      c.setFocus({ zone: 'tiles', index: 1, col: 1 })
      expect(await openCtrlEnter()).toEqual({ page: 'power' })
      c.setFocus({ zone: 'tiles', index: 2, col: 0 })
      expect(await openCtrlEnter()).toEqual({ page: 'display' })
    })

    it("on a volume slider → sound; inside an open menu → that menu's panel", async () => {
      c.setFocus({ zone: 'sliders', index: 0, col: 0 })
      expect(await openCtrlEnter()).toEqual({ page: 'sound' })
      c.setQuery('@wifi')
      expect(c.state.menu?.id).toBe('wifi')
      expect(await openCtrlEnter()).toEqual({ page: 'wifi' })
    })

    it("in the search list → the selected row's panel", async () => {
      c.setQuery('nex')
      expect(await openCtrlEnter()).toEqual({ page: 'wifi' })
    })

    it('stays off while the password form is open', () => {
      c.state.form = { ssid: 'x', security: 'WPA2', connecting: false, error: null }
      expect(active(c, 'Enter', ['ctrl'])).toEqual([])
      c.state.form = null
    })
  })

  it('Ctrl+O is off in the search list (no dashboard to expand)', () => {
    c.setQuery('wif')
    expect(active(c, 'o', ['ctrl'])).toEqual([])
  })

  it('←/→ on a slider change its volume (debounced), Shift for 1%', async () => {
    c.setFocus({ zone: 'sliders', index: 0, col: 0 })
    active(c, 'ArrowRight')[0].handler!()
    active(c, 'ArrowRight')[0].handler!()
    active(c, 'ArrowLeft', ['shift'])[0].handler!()
    expect(c.dashboard.sliders[0].device.volume).toBeCloseTo(0.51)
    expect(calls.some((x) => x.channel === 'audio:volume')).toBe(false)
    await vi.advanceTimersByTimeAsync(VOLUME_DEBOUNCE_MS)
    expect(calls.filter((x) => x.channel === 'audio:volume')).toEqual([
      { channel: 'audio:volume', payload: { id: 79, percent: 51 } },
    ])
  })

  it('the status bar shows one ↑↓←→ Navigate on tiles, ↑↓ elsewhere', () => {
    const navigateActions = (): ShellAction[] =>
      c.getKeyActions().filter((a) => a.label === 'Navigate' && (a.activeOn ? a.activeOn() : true))
    expect(navigateActions().map((a) => a.hint)).toEqual(['↑↓']) // omnibar: ↓ enters the tiles
    c.setFocus({ zone: 'tiles', index: 0, col: 0 })
    expect(navigateActions().map((a) => a.hint)).toEqual(['↑↓←→'])
    c.setFocus({ zone: 'sliders', index: 0, col: 0 })
    expect(navigateActions().map((a) => a.hint)).toEqual(['↑↓'])
  })

  it('Shift+arrows do nothing on tiles', () => {
    expect(active(c, 'ArrowRight', ['shift'])).toEqual([])
  })

  it('Ctrl+M and Space mute the focused slider; Enter opens its device menu', async () => {
    c.setFocus({ zone: 'sliders', index: 0, col: 0 })
    await active(c, 'm', ['ctrl'])[0].handler!()
    await active(c, ' ')[0].handler!()
    expect(calls.filter((x) => x.channel === 'audio:mute')).toEqual([
      { channel: 'audio:mute', payload: { id: 79 } },
      { channel: 'audio:mute', payload: { id: 79 } },
    ])
    await active(c, 'Enter')[0].handler!()
    expect(c.state.menu?.id).toBe('output')
  })

  it('list mode keeps the row actions (volume on audio rows)', () => {
    c.setQuery('pods')
    c.setSelectedIndex(c.rows.findIndex((r) => r.key === 'output:79'))
    active(c, 'ArrowRight')[0].handler!()
    expect(c.selectedRow?.kind === 'audio' && c.selectedRow.device.volume).toBeCloseTo(0.47)
  })

  const openWifiAt = (ssid: string): void => {
    c.openMenu('wifi')
    c.setMenuIndex(c.menuItems.findIndex((r) => r.kind === 'wifi' && r.network.ssid === ssid))
  }

  it('Enter on an unknown secured network opens the password form', async () => {
    responses['wifi:connect'] = () => ({ needsPassword: true })
    openWifiAt('EvAğı')
    await active(c, 'Enter')[0].handler!()
    expect(c.state.form).toEqual({
      ssid: 'EvAğı',
      security: 'WPA2',
      connecting: false,
      error: null,
    })
  })

  it('password form: rejects short passwords, then connects and closes', async () => {
    responses['wifi:connect'] = () => ({ needsPassword: true })
    openWifiAt('EvAğı')
    await active(c, 'Enter')[0].handler!()

    expect(await c.submitPassword('short')).toBe(false)
    expect(c.state.form?.error).toBeTruthy()
    expect(calls.some((x) => x.channel === 'wifi:connectNew')).toBe(false)

    expect(await c.submitPassword('hunter2hunter2')).toBe(true)
    expect(calls).toContainEqual({
      channel: 'wifi:connectNew',
      payload: { ssid: 'EvAğı', security: 'WPA2', password: 'hunter2hunter2' },
    })
    expect(c.state.form).toBeNull()
    expect(JSON.stringify(c.state)).not.toContain('hunter2')
  })

  it('password form: Escape cancels the form first, then closes the menu', async () => {
    responses['wifi:connect'] = () => ({ needsPassword: true })
    responses['wifi:connectNew'] = () => {
      throw new Error('Secrets were required')
    }
    openWifiAt('EvAğı')
    await active(c, 'Enter')[0].handler!()
    expect(await c.submitPassword('hunter2hunter2')).toBe(false)
    expect(c.state.form).toMatchObject({ connecting: false, error: 'Secrets were required' })
    active(c, 'Escape')[0].handler!()
    expect(c.state.form).toBeNull()
    expect(c.state.menu?.id).toBe('wifi')
    active(c, 'Escape')[0].handler!()
    expect(c.state.menu).toBeNull()
  })

  it('hold Delete forgets a saved network and removes a Bluetooth pairing', async () => {
    openWifiAt('Nexus')
    const [del] = active(c, 'Delete')
    expect(del.trigger).toBe('hold')
    del.handler!()
    await flush()
    expect(calls).toContainEqual({ channel: 'wifi:forget', payload: { ssid: 'Nexus' } })

    c.setQuery('testpods')
    c.setSelectedIndex(c.rows.findIndex((r) => r.kind === 'bluetooth'))
    active(c, 'Delete')[0].handler!()
    await flush()
    expect(calls).toContainEqual({ channel: 'bt:remove', payload: { mac: '00:11:22:33:44:01' } })
  })

  it('list focus rule: typing selects nothing; Forget needs a selected row', () => {
    c.setQuery('nex')
    expect(c.state.selectedIndex).toBe(-1)
    expect(computeMenuActions(c.getKeyActions()).map((a) => a.id)).not.toContain('qs-delete')
    expect(active(c, 'Delete')).toEqual([])
    active(c, 'ArrowDown')[0].handler!()
    expect(computeMenuActions(c.getKeyActions()).map((a) => a.id)).toContain('qs-delete')
    expect(active(c, 'Delete')).toHaveLength(1)
  })

  it('Delete acts on the open menu row while the omnibar is empty', () => {
    openWifiAt('Nexus')
    expect(active(c, 'Delete')).toHaveLength(1)
  })

  it('Delete is inactive for unsaved networks and on tiles', () => {
    expect(active(c, 'Delete')).toEqual([])
    openWifiAt('EvAğı')
    expect(active(c, 'Delete')).toEqual([])
  })

  it('Ctrl+R reloads with a rescan', async () => {
    calls = []
    active(c, 'r', ['ctrl'])[0].handler!()
    await flush()
    expect(calls).toContainEqual({ channel: 'state', payload: { rescan: true } })
  })

  it('drops stale state responses', async () => {
    let resolveFirst: (v: unknown) => void = () => {}
    const invoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    const original = invoke.getMockImplementation()!
    invoke.mockImplementationOnce(() => new Promise((resolve) => (resolveFirst = resolve)))
    const slow = c.reload(false)
    snapshot.toggles = [{ id: 'wifi', on: false }]
    invoke.mockImplementation(original)
    await c.reload(false)
    resolveFirst({ success: true, data: makeSnapshot() })
    await slow
    expect(c.state.snapshot?.toggles).toEqual([{ id: 'wifi', on: false }])
  })

  it('shows an error toast when a command fails', async () => {
    responses.toggle = () => {
      throw new Error('Not authorized')
    }
    active(c, 'ArrowDown')[0].handler!()
    await active(c, ' ')[0].handler!() // toggle the Wi-Fi tile
    expect((window as any).UI.toast).toHaveBeenCalledWith(
      expect.stringContaining('Not authorized'),
      {
        type: 'error',
      }
    )
  })

  it('opens the Package Manager with the missing packages', async () => {
    snapshot.missing = ['nmcli', 'wpctl']
    await c.reload(false)
    await flush()
    const install = c.getKeyActions().find((a) => a.id === 'qs-install-missing')
    install!.handler!()
    expect(window.core!.shell!.openTool).toHaveBeenCalledWith(
      'com.nuxy.packages',
      'networkmanager, wireplumber'
    )
  })
})
