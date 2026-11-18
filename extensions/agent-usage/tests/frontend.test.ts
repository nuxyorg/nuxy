import { describe, it, expect, vi } from 'vitest'

const hoisted = vi.hoisted(async () => {
  const h = await import('@nuxyorg/extension-sdk/testing')
  h.setupDomGlobals({
    ipc: { invoke: vi.fn(async () => ({ success: true, data: undefined })) },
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
import en from '../locales/en.json'
import tr from '../locales/tr.json'
import ja from '../locales/ja.json'
import { NuxyToolAgentUsageElement } from '../nuxy-tool-agent-usage.ts'

function keys(o: object, prefix = ''): string[] {
  return Object.entries(o).flatMap(([k, v]) =>
    v && typeof v === 'object' ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`]
  )
}

describe('agent-usage frontend', () => {
  it('manifest declares the nuxy-tool-agent-usage element', () => {
    expect(resolveToolElementTag(manifest as Parameters<typeof resolveToolElementTag>[0])).toBe(
      'nuxy-tool-agent-usage'
    )
  })

  it('renders into light DOM', () => {
    const el = new NuxyToolAgentUsageElement()
    expect((el as any).createRenderRoot()).toBe(el)
  })

  it('every locale has the same keys', () => {
    expect(keys(tr).sort()).toEqual(keys(en).sort())
    expect(keys(ja).sort()).toEqual(keys(en).sort())
  })
})
