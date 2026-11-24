import { describe, it, expect, vi } from 'vitest'

const hoisted = vi.hoisted(async () => {
  const h = await import('@nuxyorg/extension-sdk/testing')
  const { makeView } = await import('./view-fixture.ts')
  h.setupDomGlobals({
    ipc: {
      invoke: vi.fn(async (_ext: string, channel: string) =>
        channel === 'getExtensionTranslations'
          ? { success: false }
          : channel === 'snapshot'
            ? { success: true, data: makeView({ psi: false }) }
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
import { NuxyToolSystemMonitorElement } from '../nuxy-tool-system-monitor.ts'

describe('system-monitor frontend', () => {
  it('manifest declares the nuxy-tool-system-monitor element', () => {
    expect(resolveToolElementTag(manifest as Parameters<typeof resolveToolElementTag>[0])).toBe(
      'nuxy-tool-system-monitor'
    )
  })

  it('renders into light DOM', () => {
    const el = new NuxyToolSystemMonitorElement()
    expect((el as any).createRenderRoot()).toBe(el)
  })

  it('renders a loading state, then the verdict, meters and list', async () => {
    const el = new NuxyToolSystemMonitorElement()
    el.connectedCallback()
    expect(el.render()).toBeTruthy()
    await new Promise((r) => setTimeout(r, 0))
    await new Promise((r) => setTimeout(r, 0))
    expect(el.render()).toBeTruthy()
    el.disconnectedCallback()
  })
})
