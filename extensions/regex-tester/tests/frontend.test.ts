import { describe, it, expect, vi } from 'vitest'

const hoisted = vi.hoisted(async () => {
  const h = await import('@nuxyorg/extension-sdk/testing')
  h.setupDomGlobals({
    ipc: {
      invoke: vi.fn(async (_ext: string, channel: string) =>
        channel === 'getExtensionTranslations'
          ? { success: false }
          : channel === 'clipboardText'
            ? { success: true, data: 'a1 b22\nc' }
            : { success: true, data: channel === 'recents' ? [] : {} }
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
import { NuxyToolRegexTesterElement } from '../nuxy-tool-regex-tester.ts'

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

describe('regex-tester frontend', () => {
  it('manifest declares the nuxy-tool-regex-tester element', () => {
    expect(resolveToolElementTag(manifest as Parameters<typeof resolveToolElementTag>[0])).toBe(
      'nuxy-tool-regex-tester'
    )
  })

  it('renders into light DOM', () => {
    const el = new NuxyToolRegexTesterElement()
    expect((el as any).createRenderRoot()).toBe(el)
  })

  it('renders every panel and the library', async () => {
    const el = new NuxyToolRegexTesterElement()
    el.connectedCallback()
    expect(el.render()).toBeTruthy()
    el.query = '/(\\d)(x)?/g → <$1>'
    await wait(100)
    const c = (el as any).controller
    for (const p of ['matches', 'explain', 'replace', 'code']) {
      c.setPanel(p)
      expect(el.render()).toBeTruthy()
    }
    el.query = '(a+)+$'
    await wait(100)
    c.setPanel('explain')
    expect(el.render()).toBeTruthy()
    c.toggleLibrary()
    expect(el.render()).toBeTruthy()
    el.disconnectedCallback()
  })
})
