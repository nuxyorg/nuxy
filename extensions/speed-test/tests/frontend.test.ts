import { describe, it, expect, vi } from 'vitest'

const hoisted = vi.hoisted(async () => {
  const h = await import('@nuxyorg/extension-sdk/testing')
  h.setupDomGlobals({
    ipc: {
      invoke: vi.fn(async (_ext: string, channel: string) =>
        channel === 'getExtensionTranslations'
          ? { success: false }
          : { success: true, data: { run: null, history: [] } }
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
import { NuxyToolSpeedTestElement } from '../nuxy-tool-speed-test.ts'

describe('speed-test frontend', () => {
  it('manifest declares the nuxy-tool-speed-test element', () => {
    expect(resolveToolElementTag(manifest as Parameters<typeof resolveToolElementTag>[0])).toBe(
      'nuxy-tool-speed-test'
    )
  })

  it('renders into light DOM', () => {
    const el = new NuxyToolSpeedTestElement()
    expect((el as any).createRenderRoot()).toBe(el)
  })

  it('renders a loading state, then the idle view', async () => {
    const el = new NuxyToolSpeedTestElement()
    el.connectedCallback()
    expect(el.render()).toBeTruthy()
    await new Promise((r) => setTimeout(r, 0))
    expect(el.render()).toBeTruthy()
    el.disconnectedCallback()
  })
})
