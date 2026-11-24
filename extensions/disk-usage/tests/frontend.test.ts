import { describe, it, expect, vi } from 'vitest'

const hoisted = vi.hoisted(async () => {
  const h = await import('@nuxyorg/extension-sdk/testing')
  h.setupDomGlobals({
    ipc: {
      invoke: vi.fn(async (_ext: string, channel: string) =>
        channel === 'getExtensionTranslations'
          ? { success: false }
          : channel === 'partitions'
            ? {
                success: true,
                data: {
                  partitions: [],
                  home: '/home/user',
                  missing: { program: 'df', pkg: 'coreutils' },
                },
              }
            : channel === 'candidates'
              ? { success: true, data: { candidates: [], totalBytes: 0, at: 0, running: false } }
              : { success: true, data: { ok: true } }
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
import { NuxyToolDiskUsageElement } from '../nuxy-tool-disk-usage.ts'

describe('disk-usage frontend', () => {
  it('manifest declares the nuxy-tool-disk-usage element', () => {
    expect(resolveToolElementTag(manifest as Parameters<typeof resolveToolElementTag>[0])).toBe(
      'nuxy-tool-disk-usage'
    )
  })

  it('renders into light DOM', () => {
    const el = new NuxyToolDiskUsageElement()
    expect((el as any).createRenderRoot()).toBe(el)
  })

  it('renders a loading state, then the partitions (here: df missing)', async () => {
    const el = new NuxyToolDiskUsageElement()
    el.connectedCallback()
    expect(el.render()).toBeTruthy()
    await new Promise((r) => setTimeout(r, 0))
    expect(el.render()).toBeTruthy()
    el.disconnectedCallback()
  })
})
