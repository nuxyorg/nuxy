/* cspell:disable -- Turkish/English date vocabulary and fixtures. */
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
import settings from '../settings.json'
import en from '../locales/en.json'
import { NuxyToolCalendarElement } from '../nuxy-tool-calendar.ts'

describe('calendar frontend', () => {
  it('manifest declares the nuxy-tool-calendar element and the inline surfaces', () => {
    expect(resolveToolElementTag(manifest as Parameters<typeof resolveToolElementTag>[0])).toBe(
      'nuxy-tool-calendar'
    )
    expect(manifest).toMatchObject({
      category: 'productivity',
      providerType: 'result',
      providerGlance: true,
    })
    for (const ch of manifest.ipc.public) expect(manifest.ipc.samples).toHaveProperty(ch)
  })

  it('renders into light DOM', () => {
    const el = new NuxyToolCalendarElement()
    expect((el as any).createRenderRoot()).toBe(el)
  })

  it('every setting has translated labels', () => {
    for (const f of settings.fields) {
      expect((en.settings as Record<string, { label: string }>)[f.key]?.label).toBeTruthy()
    }
  })
})
