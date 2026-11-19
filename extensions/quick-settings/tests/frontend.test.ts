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
  })

  it('renders into light DOM', () => {
    const el = new NuxyToolQuickSettingsElement()
    expect((el as any).createRenderRoot()).toBe(el)
  })

  it('renders sections, rows and the missing-tools alert from a snapshot', async () => {
    const invoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    invoke.mockImplementation(async (_ext: string, channel: string) =>
      channel === 'state'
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
    expect(el.querySelectorAll('nuxy-section-header').length).toBe(3)
    expect(el.querySelectorAll('nuxy-list-item').length).toBe(3)
    expect(el.querySelector('nuxy-alert[variant="warning"]')?.textContent).toContain(
      'networkmanager, bluez-utils'
    )
    expect(el.querySelector('nuxy-progress-bar')?.getAttribute('value')).toBe('42')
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
