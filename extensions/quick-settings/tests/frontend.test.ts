// @vitest-environment happy-dom

import { describe, it, expect, vi, afterEach } from 'vitest'

vi.hoisted(() => {
  ;(window as any).core = {
    ipc: { invoke: vi.fn(async () => ({ success: true, data: undefined })) },
    shell: {
      registerShellActions: vi.fn(),
      refreshShellActions: vi.fn(),
      controlOmniBar: vi.fn(),
      setSearchPlaceholder: vi.fn(),
    },
    events: { on: vi.fn(() => () => {}) },
  }
})

import { resolveToolElementTag, flattenTranslations } from '@nuxyorg/core'
import enLocale from '../locales/en.json'
import manifest from '../manifest.json'
import { NuxyToolQuickSettingsElement } from '../nuxy-tool-quick-settings.ts'
import type { QuickSettingsSnapshot } from '../types.ts'

const snapshot: QuickSettingsSnapshot = {
  toggles: [{ id: 'nightLight', on: false }],
  power: [{ name: 'balanced', active: true, degraded: null }],
  audio: {
    sinks: [{ id: 79, name: 'TestPods', volume: 0.42, muted: false, isDefault: true }],
    sources: [],
  },
  wifi: null,
  bluetooth: null,
  missing: ['nmcli', 'bluetoothctl'],
}

async function flush(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve()
}

describe('quick-settings frontend', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('manifest declares the element and category', () => {
    expect(resolveToolElementTag(manifest as Parameters<typeof resolveToolElementTag>[0])).toBe(
      'nuxy-tool-quick-settings'
    )
    expect(manifest.category).toBe('system')
    // Narrow like GNOME's quick settings; the height grows when a menu opens.
    expect((manifest as any).behavior?.windowSize).toEqual({ width: 460, height: 'auto' })
  })

  it('renders into light DOM', () => {
    const el = new NuxyToolQuickSettingsElement()
    expect((el as any).createRenderRoot()).toBe(el)
  })

  async function mount(
    snap: QuickSettingsSnapshot = snapshot
  ): Promise<NuxyToolQuickSettingsElement> {
    const invoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    invoke.mockImplementation(async (_ext: string, channel: string) =>
      channel === 'state' || channel === 'cached'
        ? { success: true, data: structuredClone(snap) }
        : {
            success: true,
            data: { locale: 'en', dir: 'ltr', translations: flattenTranslations(enLocale) },
          }
    )
    const el = document.createElement('nuxy-tool-quick-settings') as NuxyToolQuickSettingsElement
    document.body.append(el)
    await flush()
    await el.updateComplete
    return el
  }

  it('empty query: a dashboard of tiles and a volume slider, no side panel', async () => {
    const el = await mount()
    expect(el.querySelector('nuxy-two-panel')).toBeNull()
    const tiles = [...el.querySelectorAll('.qs-tiles nuxy-tile')]
    expect(tiles.map((x) => x.getAttribute('label'))).toEqual(['Power mode', 'Night light'])
    expect(tiles[0].hasAttribute('menu')).toBe(true)
    expect(tiles[0].getAttribute('sublabel')).toBe('Balanced')
    // List focus rule: no tile is highlighted until ↓ moves focus out of the omnibar.
    expect(tiles[0].hasAttribute('active')).toBe(false)
    ;(el as any).controller.setFocus({ zone: 'tiles', index: 0, col: 0 })
    await (el as any).updateComplete
    expect(el.querySelector('.qs-tiles nuxy-tile')!.hasAttribute('active')).toBe(true)
    const slider = el.querySelector('.qs-sliders nuxy-tile nuxy-slider')
    expect(slider?.getAttribute('value')).toBe('42')
    // One compact line: slider + percent, short device name under it, no big title.
    const row = el.querySelector('.qs-sliders nuxy-tile')!
    expect(row.getAttribute('label') ?? '').toBe('')
    expect(row.querySelector('.qs-volume__pct')?.textContent?.trim()).toBe('42%')
    expect(row.querySelector('.qs-volume__name')?.textContent?.trim()).toBe('TestPods')
    // Two tiles: two columns, no empty cells.
    expect((el.querySelector('.qs-tiles') as HTMLElement).style.gridTemplateColumns).toContain(
      'repeat(2'
    )
    expect(el.querySelector('nuxy-alert[variant="warning"]')?.textContent).toContain(
      'networkmanager, bluez-utils'
    )
  })

  it('an open menu renders its panel right below the tile row and dims the rest', async () => {
    const el = await mount()
    const c = (el as any).controller
    c.openMenu('power')
    await el.updateComplete
    const panel = el.querySelector('nuxy-tile-panel')!
    expect(panel).not.toBeNull()
    expect(panel.previousElementSibling?.classList.contains('qs-tiles')).toBe(true)
    expect(panel.querySelectorAll('nuxy-list-item').length).toBe(1)
    const [power, night] = [...el.querySelectorAll('.qs-tiles nuxy-tile')]
    expect(power.hasAttribute('expanded')).toBe(true)
    expect(power.hasAttribute('dimmed')).toBe(false)
    expect(night.hasAttribute('dimmed')).toBe(true)
    expect(el.querySelector('.qs-sliders nuxy-tile')!.hasAttribute('dimmed')).toBe(true)
  })

  it('a VPN tile shows the active profile; its menu lists the profiles', async () => {
    const el = await mount({
      ...snapshot,
      vpn: [
        { name: 'wg0', uuid: 'u1', type: 'wireguard', active: true, managedBy: 'networkmanager' },
        { name: 'Office', uuid: 'u2', type: 'vpn', active: false, managedBy: 'networkmanager' },
      ],
    })
    const vpn = [...el.querySelectorAll('.qs-tiles nuxy-tile')].find(
      (x) => x.getAttribute('label') === 'VPN'
    )!
    expect(vpn.getAttribute('sublabel')).toBe('wg0')
    expect(vpn.hasAttribute('on')).toBe(true)
    ;(el as any).controller.openMenu('vpn')
    await el.updateComplete
    const items = [...el.querySelectorAll('nuxy-tile-panel nuxy-list-item')]
    expect(items.map((x) => x.querySelector('nuxy-list-item-text')?.textContent?.trim())).toEqual([
      expect.stringContaining('wg0'),
      expect.stringContaining('Office'),
    ])
  })

  it('a wg-quick tunnel is read-only: hint to Ctrl+K, shimmer while the password is asked', async () => {
    const el = await mount({
      ...snapshot,
      vpn: [
        {
          name: 'wg0',
          uuid: 'wg-quick@wg0',
          type: 'wireguard',
          active: true,
          managedBy: 'wg-quick',
        },
      ],
      tunnelOp: { id: 1, name: 'wg0', on: false, state: 'pending' },
    })
    const tile = [...el.querySelectorAll('.qs-tiles nuxy-tile')].find(
      (x) => x.getAttribute('label') === 'VPN'
    )!
    expect(tile.hasAttribute('busy')).toBe(true)
    ;(el as any).controller.openMenu('vpn')
    await el.updateComplete
    const item = el.querySelector('nuxy-tile-panel nuxy-list-item')!
    expect(item.querySelector('nuxy-list-item-meta')?.textContent).toContain('Ctrl+K')
    expect(item.querySelector('nuxy-shimmer-text')?.getAttribute('text')).toBe('wg0')
  })

  it('a Wi-Fi menu with the radio off says Enter turns it on', async () => {
    const el = await mount({
      ...snapshot,
      toggles: [{ id: 'wifi', on: false }],
      wifi: { device: 'wlan0', enabled: false, networks: [], known: [] },
      missing: [],
    })
    ;(el as any).controller.openMenu('wifi')
    await el.updateComplete
    expect(el.querySelector('nuxy-tile-panel')?.textContent).toContain('Press Enter to turn it on')
  })

  it('while searching for networks the Wi-Fi menu shimmers and its header spins', async () => {
    const el = await mount({
      ...snapshot,
      toggles: [{ id: 'wifi', on: true }],
      wifi: { device: 'wlan0', enabled: true, networks: [], known: [] },
      missing: [],
    })
    const c = (el as any).controller
    c.openMenu('wifi')
    c.store.setState({ scanning: 'wifi' })
    await el.updateComplete
    const panel = el.querySelector('nuxy-tile-panel')!
    expect(panel.hasAttribute('busy')).toBe(true)
    expect(panel.querySelector('nuxy-shimmer-text')?.getAttribute('text')).toBe(
      'Searching for networks…'
    )
  })

  it('the output device menu opens below its slider', async () => {
    const el = await mount()
    ;(el as any).controller.openMenu('output')
    await el.updateComplete
    const panel = el.querySelector('nuxy-tile-panel')!
    expect(panel.previousElementSibling?.localName).toBe('nuxy-tile')
    expect(panel.previousElementSibling?.querySelector('nuxy-slider')).not.toBeNull()
  })

  it('free text shows the filtered list with sections and rows, still without a side panel', async () => {
    const el = await mount()
    el.query = 'e' // Balanced, TestPods
    await el.updateComplete
    expect(el.querySelector('nuxy-two-panel')).toBeNull()
    expect(el.querySelector('nuxy-tile')).toBeNull()
    expect(el.querySelectorAll('nuxy-section-header').length).toBe(2)
    expect(el.querySelectorAll('nuxy-list-item').length).toBe(2)
    expect(el.querySelector('nuxy-progress-bar')?.getAttribute('value')).toBe('42')
  })

  it('a busy tile shimmers its label', async () => {
    const el = await mount()
    ;(el as any).controller.store.setState({ busy: 'toggle:nightLight' })
    await el.updateComplete
    const night = [...el.querySelectorAll('.qs-tiles nuxy-tile')][1]
    expect(night.hasAttribute('busy')).toBe(true)
  })

  it('a busy row shimmers its own title (no extra subtext line, no height change)', async () => {
    const invoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    invoke.mockImplementation(async (_ext: string, channel: string) =>
      channel === 'state' || channel === 'cached'
        ? { success: true, data: snapshot }
        : {
            success: true,
            data: { locale: 'en', dir: 'ltr', translations: flattenTranslations(enLocale) },
          }
    )
    const el = document.createElement('nuxy-tool-quick-settings') as NuxyToolQuickSettingsElement
    document.body.append(el)
    await flush()
    await el.updateComplete
    const c = (el as any).controller
    el.query = 'night'
    await el.updateComplete
    const key = c.rows.find((r: any) => r.kind === 'toggle').key
    const rowEl = () =>
      el.querySelectorAll('nuxy-list-item')[c.rows.findIndex((r: any) => r.key === key)]
    const metaBefore = rowEl().querySelectorAll('nuxy-list-item-meta').length

    c.store.setState({ busy: key })
    await el.updateComplete
    const title = rowEl().querySelector('nuxy-list-item-text')!
    const shimmer = title.querySelector('nuxy-shimmer-text')
    expect(shimmer).not.toBeNull()
    expect(shimmer!.getAttribute('size')).toBe('inherit')
    expect(rowEl().querySelectorAll('nuxy-list-item-meta').length).toBe(metaBefore)
  })
})
