import { describe, it, expect, vi } from 'vitest'

const hoisted = vi.hoisted(async () => {
  const h = await import('@nuxyorg/extension-sdk/testing')
  h.setupDomGlobals({
    ipc: {
      invoke: vi.fn(async (_ext: string, channel: string) =>
        channel === 'getExtensionTranslations' ? { success: false } : { success: true, data: null }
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
import { NuxyToolColorToolElement } from '../nuxy-tool-color-tool.ts'

describe('color-tool frontend', () => {
  it('manifest declares the nuxy-tool-color-tool element', () => {
    expect(resolveToolElementTag(manifest as Parameters<typeof resolveToolElementTag>[0])).toBe(
      'nuxy-tool-color-tool'
    )
  })

  it('renders into light DOM', () => {
    const el = new NuxyToolColorToolElement()
    expect((el as any).createRenderRoot()).toBe(el)
  })

  it('renders the empty state, a color, a pair and an invalid query', async () => {
    const el = new NuxyToolColorToolElement()
    el.connectedCallback()
    expect(el.render()).toBeTruthy()
    for (const q of ['#ff8800', '#222 on #fff', 'nope']) {
      el.query = q
      await new Promise((r) => setTimeout(r, 0))
      expect(el.render()).toBeTruthy()
    }
    el.attachments = []
    el.disconnectedCallback()
  })
})
