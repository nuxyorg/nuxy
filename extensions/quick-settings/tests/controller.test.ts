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
import { QuickSettingsController, TICK_MS, VOLUME_DEBOUNCE_MS } from '../controller.ts'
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

  it('section tokens filter rows and the Ctrl+K menu sets them', () => {
    c.setQuery('@wifi')
    expect(c.rows.map((r) => r.section)).toEqual(['wifi', 'wifi'])
    const menu = actions(c).find((a) => a.id === 'qs-section-audio')!
    menu.handler!()
    expect(window.core!.shell!.controlOmniBar).toHaveBeenCalledWith({
      type: 'set',
      value: '@wifi @audio',
    })
  })

  it('Enter toggles the selected switch and reloads', async () => {
    c.setSelectedIndex(1) // night light
    const [enter] = active(c, 'Enter')
    await enter.handler!()
    expect(calls).toContainEqual({ channel: 'toggle', payload: { id: 'nightLight', on: true } })
    expect(calls.filter((x) => x.channel === 'state').length).toBeGreaterThan(1)
  })

  it('Space acts like Enter on the selected row (not while text is typed)', async () => {
    c.store.setState({ query: 'x' })
    expect(active(c, ' ')).toEqual([])
    c.store.setState({ query: '' })
    c.setSelectedIndex(2) // balanced
    const [space] = active(c, ' ')
    await space.handler!()
    expect(calls).toContainEqual({ channel: 'power:set', payload: { profile: 'balanced' } })
  })

  it('arrow keys change the volume of audio rows (debounced), Shift for 1%', async () => {
    const idx = c.rows.findIndex((r) => r.key === 'output:79')
    c.setSelectedIndex(idx)
    active(c, 'ArrowRight')[0].handler!()
    active(c, 'ArrowRight')[0].handler!()
    active(c, 'ArrowLeft', ['shift'])[0].handler!()
    expect(c.selectedRow?.kind === 'audio' && c.selectedRow.device.volume).toBeCloseTo(0.51)
    expect(calls.some((x) => x.channel === 'audio:volume')).toBe(false)
    await vi.advanceTimersByTimeAsync(VOLUME_DEBOUNCE_MS)
    expect(calls.filter((x) => x.channel === 'audio:volume')).toEqual([
      { channel: 'audio:volume', payload: { id: 79, percent: 51 } },
    ])
  })

  it('volume keys are inactive on non-audio rows', () => {
    c.setSelectedIndex(0)
    expect(active(c, 'ArrowRight')).toEqual([])
  })

  it('Ctrl+M toggles mute on audio rows', async () => {
    c.setSelectedIndex(c.rows.findIndex((r) => r.key === 'output:79'))
    await active(c, 'm', ['ctrl'])[0].handler!()
    expect(calls).toContainEqual({ channel: 'audio:mute', payload: { id: 79 } })
  })

  it('Enter on an unknown secured network opens the password form', async () => {
    responses['wifi:connect'] = () => ({ needsPassword: true })
    c.setSelectedIndex(c.rows.findIndex((r) => r.key === 'wifi:EvAğı'))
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
    c.setSelectedIndex(c.rows.findIndex((r) => r.key === 'wifi:EvAğı'))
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

  it('password form keeps the form open with the error when connecting fails', async () => {
    responses['wifi:connect'] = () => ({ needsPassword: true })
    responses['wifi:connectNew'] = () => {
      throw new Error('Secrets were required')
    }
    c.setSelectedIndex(c.rows.findIndex((r) => r.key === 'wifi:EvAğı'))
    await active(c, 'Enter')[0].handler!()
    expect(await c.submitPassword('hunter2hunter2')).toBe(false)
    expect(c.state.form).toMatchObject({ connecting: false, error: 'Secrets were required' })
    c.cancelForm()
    expect(c.state.form).toBeNull()
  })

  it('hold Delete forgets a saved network and removes a Bluetooth pairing', async () => {
    c.setSelectedIndex(c.rows.findIndex((r) => r.key === 'wifi:Nexus'))
    const [del] = active(c, 'Delete')
    expect(del.trigger).toBe('hold')
    del.handler!()
    await flush()
    expect(calls).toContainEqual({ channel: 'wifi:forget', payload: { ssid: 'Nexus' } })

    c.setSelectedIndex(c.rows.findIndex((r) => r.kind === 'bluetooth'))
    active(c, 'Delete')[0].handler!()
    await flush()
    expect(calls).toContainEqual({ channel: 'bt:remove', payload: { mac: '00:11:22:33:44:01' } })
  })

  it('Ctrl+K offers Forget/Remove for the visibly selected row before the list is focused', () => {
    c.store.setState({
      selectedIndex: c.rows.findIndex((r) => r.key === 'wifi:Nexus'),
      listFocused: false,
    })
    expect(computeMenuActions(c.getKeyActions()).map((a) => a.id)).toContain('qs-delete')
    c.store.setState({ query: 'nex' }) // typed text: the key needs list focus
    expect(active(c, 'Delete')).toEqual([])
  })

  it('Delete acts on the visibly selected row while the omnibar is empty', () => {
    c.store.setState({
      selectedIndex: c.rows.findIndex((r) => r.key === 'wifi:Nexus'),
      listFocused: false,
      query: '',
    })
    expect(active(c, 'Delete')).toHaveLength(1)
  })

  it('Delete is inactive for unsaved networks', () => {
    c.setSelectedIndex(c.rows.findIndex((r) => r.key === 'wifi:EvAğı'))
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
    c.setSelectedIndex(0)
    await active(c, 'Enter')[0].handler!()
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
