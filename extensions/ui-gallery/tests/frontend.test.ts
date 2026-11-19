import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const hoisted = vi.hoisted(async () => {
  const h = await import('@nuxyorg/extension-sdk/testing')
  h.setupDomGlobals({
    ipc: { invoke: vi.fn() },
    shell: { refreshShellActions: vi.fn(), setFooterPortal: vi.fn() },
  })
  return h
})

vi.mock('@nuxyorg/core', async () => {
  const actual = await vi.importActual<typeof import('@nuxyorg/core')>('@nuxyorg/core')
  return (await hoisted).createNuxyCoreMock(actual as Record<string, unknown>)
})

import { resolveToolElementTag } from '@nuxyorg/core'
import manifest from '../manifest.json'

describe('ui-gallery manifest', () => {
  it('declares nuxy-tool-ui-gallery', () => {
    expect(resolveToolElementTag(manifest as never)).toBe('nuxy-tool-ui-gallery')
  })
})

describe('nuxy-tool-ui-gallery element', () => {
  beforeEach(async () => {
    vi.resetModules()
    customElements.registry.clear()
    await import('../frontend.ts')
  })

  afterEach(() => {
    customElements.registry.clear()
  })

  it('registers the custom element on import', () => {
    expect(customElements.get('nuxy-tool-ui-gallery')).toBeDefined()
  })
})
