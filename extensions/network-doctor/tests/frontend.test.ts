import { describe, it, expect, vi } from 'vitest'

const hoisted = vi.hoisted(async () => {
  const h = await import('@nuxyorg/extension-sdk/testing')
  const { healthyResults } = await import('./helpers.ts')
  const run = {
    status: 'done',
    results: healthyResults(),
    verdict: { rule: 'healthy', params: {} },
    score: { overall: 100, grade: 'great' },
    startedAt: Date.now(),
    finishedAt: Date.now(),
    error: null,
  }
  h.setupDomGlobals({
    ipc: {
      invoke: vi.fn(async (_ext: string, channel: string) =>
        channel === 'getExtensionTranslations'
          ? { success: false }
          : { success: true, data: { run, history: [], maskAddresses: true } }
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
import { NuxyToolNetworkDoctorElement } from '../nuxy-tool-network-doctor.ts'

describe('network-doctor frontend', () => {
  it('manifest declares the nuxy-tool-network-doctor element', () => {
    expect(resolveToolElementTag(manifest as Parameters<typeof resolveToolElementTag>[0])).toBe(
      'nuxy-tool-network-doctor'
    )
  })

  it('renders into light DOM', () => {
    const el = new NuxyToolNetworkDoctorElement()
    expect((el as any).createRenderRoot()).toBe(el)
  })

  it('renders a loading state, then the finished run', async () => {
    const el = new NuxyToolNetworkDoctorElement()
    el.connectedCallback()
    expect(el.render()).toBeTruthy()
    await new Promise((r) => setTimeout(r, 0))
    expect(el.render()).toBeTruthy()
    el.disconnectedCallback()
  })
})
