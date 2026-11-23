import { describe, it, expect, vi } from 'vitest'

const hoisted = vi.hoisted(async () => {
  const h = await import('@nuxyorg/extension-sdk/testing')
  h.setupDomGlobals({
    ipc: {
      invoke: vi.fn(async (_ext: string, channel: string) =>
        channel === 'getExtensionTranslations'
          ? { success: false }
          : channel === 'list'
            ? {
                success: true,
                data: {
                  filter: { type: 'all', proto: null },
                  rows: [],
                  free: null,
                  missing: [{ program: 'ss', pkg: 'iproute2' }],
                  refreshMs: 0,
                },
              }
            : { success: true, data: null }
      ),
    },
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
import { NuxyToolPortFinderElement } from '../nuxy-tool-port-finder.ts'

describe('port-finder frontend', () => {
  it('manifest declares the nuxy-tool-port-finder element', () => {
    expect(resolveToolElementTag(manifest as Parameters<typeof resolveToolElementTag>[0])).toBe(
      'nuxy-tool-port-finder'
    )
  })

  it('renders into light DOM', () => {
    const el = new NuxyToolPortFinderElement()
    expect((el as any).createRenderRoot()).toBe(el)
  })

  it('renders a loading state, then the list (here: a missing program)', async () => {
    const el = new NuxyToolPortFinderElement()
    el.connectedCallback()
    expect(el.render()).toBeTruthy()
    await new Promise((r) => setTimeout(r, 0))
    expect(el.render()).toBeTruthy()
    el.disconnectedCallback()
  })
})
