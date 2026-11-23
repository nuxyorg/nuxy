import { describe, it, expect, vi } from 'vitest'

const hoisted = vi.hoisted(async () => {
  const h = await import('@nuxyorg/extension-sdk/testing')
  h.setupDomGlobals({
    ipc: {
      invoke: vi.fn(async (_ext: string, channel: string) =>
        channel === 'getExtensionTranslations' ? { success: false } : { success: true, data: {} }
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
import { NuxyToolDevToolkitElement } from '../nuxy-tool-dev-toolkit.ts'

describe('dev-toolkit frontend', () => {
  it('manifest declares the nuxy-tool-dev-toolkit element', () => {
    expect(resolveToolElementTag(manifest as Parameters<typeof resolveToolElementTag>[0])).toBe(
      'nuxy-tool-dev-toolkit'
    )
  })

  it('renders into light DOM', () => {
    const el = new NuxyToolDevToolkitElement()
    expect((el as any).createRenderRoot()).toBe(el)
  })

  it('renders the generators, then the conversions for a query', async () => {
    const el = new NuxyToolDevToolkitElement()
    el.connectedCallback()
    expect(el.render()).toBeTruthy()
    el.query = '{"a":1}'
    await new Promise((r) => setTimeout(r, 0))
    expect(el.render()).toBeTruthy()
    el.query = '{"a":1'
    expect(el.render()).toBeTruthy()
    el.disconnectedCallback()
  })
})
