/* cspell:disable -- city names, station codes and Turkish fixtures. */
import { describe, it, expect, vi } from 'vitest'

const hoisted = vi.hoisted(async () => {
  const h = await import('@nuxyorg/extension-sdk/testing')
  h.setupDomGlobals({
    ipc: { invoke: vi.fn(async () => ({ success: true, data: undefined })) },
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

import { resolveToolElementTag } from '@nuxyorg/core'
import manifest from '../manifest.json'
import { NuxyToolWorldClockElement } from '../nuxy-tool-world-clock.ts'

describe('world-clock frontend', () => {
  it('manifest declares the nuxy-tool-world-clock element', () => {
    expect(resolveToolElementTag(manifest as Parameters<typeof resolveToolElementTag>[0])).toBe(
      'nuxy-tool-world-clock'
    )
  })

  it('renders into light DOM', () => {
    const el = new NuxyToolWorldClockElement()
    expect((el as any).createRenderRoot()).toBe(el)
  })

  it('renders a loading state, then the two panels with the city list', async () => {
    const invoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    invoke.mockImplementation(async (_ext: string, channel: string) =>
      channel === 'list'
        ? {
            success: true,
            data: {
              cities: [
                {
                  id: 'RJTI|Tokyo',
                  name: 'Tokyo',
                  tz: 'Asia/Tokyo',
                  source: 'gweather',
                  addedAt: 1,
                },
              ],
              localTz: 'Europe/Istanbul',
              gweather: false,
              gnome: { available: true, sync: true },
              hour12: false,
            },
          }
        : { success: true, data: undefined }
    )
    const el = new NuxyToolWorldClockElement()
    el.connectedCallback()
    const flat = (v: unknown): string => {
      const r = v as { strings?: readonly string[]; values?: unknown[] } | null
      if (!r || typeof r !== 'object') return String(v ?? '')
      if (Array.isArray(r)) return r.map(flat).join('')
      return (r.strings ?? []).join('') + (r.values ?? []).map(flat).join('')
    }
    expect(flat(el.render())).toContain('nuxy-loading-state')
    await new Promise((resolve) => setTimeout(resolve, 0))
    // The test `html` stub keeps only the static template strings.
    expect(flat(el.render())).toContain('nuxy-two-panel')
    const view = el as any
    expect(flat(view.renderLeft())).toContain('nuxy-list')
    expect(view.controller.rows.map((r: { name: string }) => r.name)).toEqual(['Istanbul', 'Tokyo'])
    const row = flat(view.renderRow(view.controller.rows[1], 1, true, false))
    expect(row).toContain('nuxy-list-item')
    expect(row).toContain('nuxy-icon')
    // List focus rule: nothing is selected until ArrowDown moves into the list.
    expect(flat(view.renderRight())).toContain('nuxy-empty-state')
    view.controller.setSelectedIndex(0)
    expect(flat(view.renderRight())).toContain('nuxy-heading')
    el.disconnectedCallback()
  })
})
