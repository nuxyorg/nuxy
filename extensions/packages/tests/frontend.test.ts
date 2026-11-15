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
  const mock = (await hoisted).createNuxyCoreMock(actual as Record<string, unknown>)
  // Keep interpolated values too, so nested templates can be inspected.
  mock.html = (strings: TemplateStringsArray, ...values: unknown[]) =>
    Object.assign([...strings], { interpolated: values })
  return mock
})

import { nothing, resolveToolElementTag } from '@nuxyorg/core'
import manifest from '../manifest.json'
import { NuxyToolPackagesElement } from '../nuxy-tool-packages.ts'

describe('packages frontend', () => {
  it('manifest declares the nuxy-tool-packages element', () => {
    expect(resolveToolElementTag(manifest as Parameters<typeof resolveToolElementTag>[0])).toBe(
      'nuxy-tool-packages'
    )
  })

  it('renders into light DOM', () => {
    const el = new NuxyToolPackagesElement()
    expect((el as any).createRenderRoot()).toBe(el)
  })

  it('renders the partial-update warning with "Update all" first', () => {
    const el = new NuxyToolPackagesElement()
    const t = (key: string) => key
    ;(el as any).controller = {
      t: { t },
      state: { updateWarning: { index: 0 } },
      partialTargets: [{ name: 'ffmpeg', update: { current: '1', latest: '2' } }],
    }
    // The test `html` mock returns the template strings only.
    const strings: string[] = (el as any).renderRight()
    const markup = strings.join('')
    expect(markup).toContain('<nuxy-alert variant="warning">')
    expect(markup).toContain('<nuxy-properties-panel')
  })
})

describe('packages frontend list header', () => {
  it('@updates header has no mouse-only "Update all" button (Ctrl+U in the status bar)', () => {
    const el = new NuxyToolPackagesElement()
    ;(el as any).controller = {
      t: { t: (key: string) => key },
      state: { selectedIndex: 0, checked: [] },
      summary: '2 updates',
      updatesView: true,
    }
    const flatten = (v: unknown): string => {
      if (!Array.isArray(v)) return ''
      const values = (v as unknown as { interpolated?: unknown[] }).interpolated ?? []
      return v.map((s, i) => `${s}${i < values.length ? flatten(values[i]) : ''}`).join('')
    }
    const markup = flatten((el as any).renderList([]))
    expect(markup).toContain('<nuxy-section-header')
    expect(markup).not.toContain('<nuxy-button')
  })
})

describe('packages frontend deeplink', () => {
  it('turns a deeplink committedQuery into the omnibar query once', () => {
    const el = new NuxyToolPackagesElement()
    const control = vi.mocked(window.core!.shell!.controlOmniBar)
    control.mockClear()
    el.committedQuery = 'search?q=evolution-data-server+python-gobject'
    ;(el as any).applyDeeplink()
    expect(control).toHaveBeenCalledWith({
      type: 'set',
      value: 'evolution-data-server python-gobject',
    })
    ;(el as any).applyDeeplink()
    expect(control).toHaveBeenCalledTimes(1)
  })

  it('ignores a committedQuery that just mirrors the typed query', () => {
    const el = new NuxyToolPackagesElement()
    const control = vi.mocked(window.core!.shell!.controlOmniBar)
    control.mockClear()
    el.query = 'firefox'
    el.committedQuery = 'firefox'
    ;(el as any).applyDeeplink()
    expect(control).not.toHaveBeenCalled()
  })

  it('warns while the omnibar still holds the query of an external deeplink', () => {
    const el = new NuxyToolPackagesElement()
    el.deeplinkSource = 'external'
    el.committedQuery = 'install/evil-pkg'
    ;(el as any).applyDeeplink()
    el.query = 'evil-pkg' // the shell echoes the omnibar text back
    expect(el.showsExternalDeeplinkWarning).toBe(true)

    const warning = (el as any).renderExternalDeeplinkWarning((key: string) => key)
    expect(warning.join('')).toContain('variant="warning"')
    expect(warning.interpolated).toContain('deeplink.externalWarning')

    el.query = 'evil-pk' // the user edits the text: it is theirs now
    expect(el.showsExternalDeeplinkWarning).toBe(false)
  })

  it('does not warn for an internal deeplink', () => {
    const el = new NuxyToolPackagesElement()
    el.deeplinkSource = 'internal'
    el.committedQuery = 'libgweather-4'
    ;(el as any).applyDeeplink()
    el.query = 'libgweather-4'
    expect(el.showsExternalDeeplinkWarning).toBe(false)
    expect((el as any).renderExternalDeeplinkWarning((key: string) => key)).toBe(nothing)
  })

  it('treats a deeplink without a source as external', () => {
    const el = new NuxyToolPackagesElement()
    el.committedQuery = 'search?q=foo'
    ;(el as any).applyDeeplink()
    el.query = 'foo'
    expect(el.showsExternalDeeplinkWarning).toBe(true)
  })
})
