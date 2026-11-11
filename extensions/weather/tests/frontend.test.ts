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
import { NuxyToolWeatherElement } from '../nuxy-tool-weather.ts'

describe('weather frontend', () => {
  it('manifest declares the element, result card, glance and category', () => {
    expect(resolveToolElementTag(manifest as Parameters<typeof resolveToolElementTag>[0])).toBe(
      'nuxy-tool-weather'
    )
    expect(manifest.providerType).toBe('result')
    expect(manifest.providerGlance).toBe(true)
    expect(manifest.category).toBe('productivity')
    expect(manifest.ipc.public.every((ch) => ch in manifest.ipc.samples)).toBe(true)
  })

  it('renders into light DOM', () => {
    const el = new NuxyToolWeatherElement()
    expect((el as any).createRenderRoot()).toBe(el)
  })

  it('localizes every settings field', () => {
    const labels = en.settings as Record<string, { label?: string }>
    for (const field of settings.fields)
      expect(labels[field.key]?.label).toEqual(expect.any(String))
  })
})
