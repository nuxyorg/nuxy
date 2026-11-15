import { describe, it, expect, vi } from 'vitest'

const hoisted = vi.hoisted(async () => {
  const h = await import('@nuxyorg/extension-sdk/testing')
  h.setupDomGlobals({
    ipc: {
      invoke: vi.fn(async (_ext: string, channel: string) =>
        channel === 'list'
          ? { success: true, data: { tabs: [], paired: false, keyId: 'abcd1234' } }
          : { success: false }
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
import { NuxyToolBeaverElement } from '../nuxy-tool-beaver.ts'

describe('beaver frontend', () => {
  it('manifest declares the nuxy-tool-beaver element', () => {
    expect(resolveToolElementTag(manifest as Parameters<typeof resolveToolElementTag>[0])).toBe(
      'nuxy-tool-beaver'
    )
  })

  it('declares background deeplinks for media and tab-closed', () => {
    expect(manifest.deeplinks).toEqual({
      schemes: ['media', 'tab-closed'],
      background: ['media', 'tab-closed'],
    })
  })

  it('renders into light DOM', () => {
    const el = new NuxyToolBeaverElement()
    expect((el as any).createRenderRoot()).toBe(el)
  })

  it('renders loading, then the unpaired empty state', async () => {
    const el = new NuxyToolBeaverElement()
    el.connectedCallback()
    expect(el.render()).toBeTruthy()
    await new Promise((r) => setTimeout(r, 0))
    expect(el.render()).toBeTruthy()
    el.disconnectedCallback()
  })
})
