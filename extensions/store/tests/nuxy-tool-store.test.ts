import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const hoisted = vi.hoisted(async () => {
  const h = await import('@nuxyorg/extension-sdk/testing')
  h.setupDomGlobals({
    ipc: {
      invoke: vi.fn(async (_ext: string, channel: string) => {
        if (channel === 'getExtensionTranslations') {
          return {
            success: true,
            data: {
              locale: 'en',
              dir: 'ltr',
              translations: { 'search.placeholder': 'Search extensions' },
            },
          }
        }
        return { success: true, data: [] }
      }),
    },
    shell: {
      registerShellActions: vi.fn(),
      refreshShellActions: vi.fn(),
      setSearchPlaceholder: vi.fn(),
    },
    events: { on: vi.fn(() => () => {}) },
  })
  return h
})

// Mock @nuxyorg/core package
vi.mock('@nuxyorg/core', async () => {
  const actual = await vi.importActual<typeof import('@nuxyorg/core')>('@nuxyorg/core')
  const mock = (await hoisted).createNuxyCoreMock(actual as Record<string, unknown>)
  // Keep interpolated values too, so nested templates can be inspected.
  mock.html = (strings: TemplateStringsArray, ...values: unknown[]) =>
    Object.assign([...strings], { interpolated: values })
  return mock
})

/** Joins a mocked template and its nested templates into one markup string. */
function flatten(v: unknown): string {
  if (!Array.isArray(v)) return ''
  const values = (v as unknown as { interpolated?: unknown[] }).interpolated ?? []
  return v.map((s, i) => `${s}${i < values.length ? flatten(values[i]) : ''}`).join('')
}

import { resolveToolElementTag } from '@nuxyorg/core'
import storeManifest from '../manifest.json'

describe('store tool element manifest', () => {
  it('declares nuxy-tool-store tag', () => {
    expect(resolveToolElementTag(storeManifest as any)).toBe('nuxy-tool-store')
  })
})

describe('nuxy-tool-store element', () => {
  beforeEach(async () => {
    vi.resetModules()
    customElements.registry.clear()
    await import('../frontend.ts')
  })

  afterEach(() => {
    customElements.registry.clear()
  })

  it('registers custom element on import', () => {
    expect(customElements.get('nuxy-tool-store')).toBeDefined()
  })

  it('forwards query property to controller on updates', async () => {
    const Ctor = customElements.get('nuxy-tool-store')!
    const el = new Ctor() as any

    el.connectedCallback()
    el.extensionId = 'com.nuxy.store'
    el.query = 'nyaa'
    el.committedQuery = 'nyaa search'
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(el.query).toBe('nyaa')
    expect(el.committedQuery).toBe('nyaa search')
    expect(el.extensionId).toBe('com.nuxy.store')
    expect(window.core.shell!.registerShellActions).toHaveBeenCalled()
    expect(window.core.shell!.setSearchPlaceholder).toHaveBeenCalled()
  })

  it('cleans up on disconnect', () => {
    const Ctor = customElements.get('nuxy-tool-store')!
    const el = new Ctor() as any
    el.connectedCallback()
    el.disconnectedCallback()
    expect(window.core.shell!.registerShellActions).toHaveBeenCalledWith(null)
  })
})

describe('nuxy-tool-store detail panel', () => {
  beforeEach(async () => {
    vi.resetModules()
    customElements.registry.clear()
    await import('../frontend.ts')
  })

  afterEach(() => {
    customElements.registry.clear()
  })

  it.each([
    ['not installed', { installed: false, canUpdate: false }],
    ['updatable', { installed: true, canUpdate: true }],
  ])('has no mouse-only install/update button when %s (Enter in the status bar)', (_, flags) => {
    const Ctor = customElements.get('nuxy-tool-store')!
    const el = new Ctor() as any
    el.controller = {
      t: { t: (key: string) => key },
      selectedExtension: {
        id: 'com.example.ext',
        name: 'Example',
        author: 'someone',
        version: '1.0.0',
        type: 'tool',
        description: 'An example',
        permissions: [],
        isSystem: false,
        ...flags,
      },
    }
    const markup = flatten(el.renderDetail())
    expect(markup).toContain('nuxy-store-detail-panel')
    expect(markup).not.toContain('<nuxy-button')
  })
})
