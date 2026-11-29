import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const hoisted = vi.hoisted(async () => {
  const h = await import('@nuxyorg/extension-sdk/testing')
  h.setupDomGlobals({
    ipc: { invoke: vi.fn() },
    shell: {
      registerShellActions: vi.fn(),
      refreshShellActions: vi.fn(),
      setSearchPlaceholder: vi.fn(),
    },
    window: { hide: vi.fn() },
    events: { on: vi.fn(() => () => {}) },
    deeplink: { dispatch: vi.fn() },
  })
  return h
})

vi.mock('@nuxyorg/core', async () => {
  const actual = await vi.importActual<typeof import('@nuxyorg/core')>('@nuxyorg/core')
  return (await hoisted).createNuxyCoreMock(actual as Record<string, unknown>)
})

import { flattenShellActions, flattenTranslations } from '@nuxyorg/core'
import type { ShellAction } from '@nuxyorg/core'
import { FileConverterController } from '../controller.ts'
import enLocale from '../locales/en.json'
import type { ConvertResult, InputInfo, ResolveResult } from '../types.ts'
import { t } from './helpers.ts'

const enTranslations = flattenTranslations(enLocale)

const sampleInput = (over: Partial<InputInfo> = {}): InputInfo => {
  const path = over.path ?? '/home/user/photo.png'
  return {
    path,
    paths: over.paths ?? [path],
    thumbs: over.thumbs ?? [],
    name: 'photo.png',
    family: 'image',
    ext: 'png',
    size: 1024,
    fromClipboardImage: false,
    targets: [
      { id: 'jpeg', ext: 'jpg', label: 'JPEG', binary: 'magick', mode: 'single' },
      { id: 'webp', ext: 'webp', label: 'WebP', binary: 'magick', mode: 'single' },
    ],
    ...over,
  }
}

let c: FileConverterController
let ipc: ReturnType<typeof vi.fn>
let toast: ReturnType<typeof vi.fn>

const settle = () => vi.advanceTimersByTimeAsync(0)
const all = (): ShellAction[] => flattenShellActions(c.getKeyActions())
const action = (id: string) => {
  const a = all().find((x) => x.id === id)
  if (!a) throw new Error(`no action ${id}`)
  return a
}
const press = async (id: string) => {
  expect(action(id).activeOn?.() ?? true).toBe(true)
  action(id).handler?.()
  await settle()
}

function ok<T>(data: T) {
  return { success: true, data }
}

beforeEach(async () => {
  vi.useFakeTimers()
  toast = vi.fn()
  window.UI = { toast } as any
  ipc = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
  ipc.mockImplementation(async (target: string, channel: string) => {
    if (target === 'kernel' && channel === 'getExtensionTranslations') {
      return ok({ locale: 'en', dir: 'ltr', translations: enTranslations })
    }
    return ok(null)
  })
  c = new FileConverterController(() => {})
  c.connect()
  await settle()
})

afterEach(() => {
  c.disconnect()
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('Ctrl+V paste', () => {
  it('registers an always-active Ctrl+V paste action', () => {
    const paste = action('fc-paste')
    expect(paste.key).toBe('v')
    expect(paste.modifiers).toEqual(['ctrl'])
    expect(paste.activeOn?.()).toBe(true)
  })

  it('loads input from resolveClipboard', async () => {
    ipc.mockImplementation(async (target: string, channel: string) => {
      if (target === 'kernel' && channel === 'getExtensionTranslations') {
        return ok({ locale: 'en', dir: 'ltr', translations: enTranslations })
      }
      if (channel === 'resolveClipboard') {
        return ok({ status: 'ok', input: sampleInput() } satisfies ResolveResult)
      }
      return ok(null)
    })
    await press('fc-paste')
    expect(c.state.phase).toBe('ready')
    expect(c.state.input?.name).toBe('photo.png')
    expect(c.targets).toHaveLength(2)
  })

  it('shows empty toast when clipboard is empty', async () => {
    ipc.mockImplementation(async (target: string, channel: string) => {
      if (target === 'kernel' && channel === 'getExtensionTranslations') {
        return ok({ locale: 'en', dir: 'ltr', translations: enTranslations })
      }
      if (channel === 'resolveClipboard') {
        return ok({ status: 'empty', error: t('error.emptyClipboard') } satisfies ResolveResult)
      }
      return ok(null)
    })
    await press('fc-paste')
    expect(c.state.phase).toBe('empty')
    expect(toast).toHaveBeenCalled()
  })
})

describe('convert', () => {
  async function pasteReady() {
    ipc.mockImplementation(async (target: string, channel: string) => {
      if (target === 'kernel' && channel === 'getExtensionTranslations') {
        return ok({ locale: 'en', dir: 'ltr', translations: enTranslations })
      }
      if (channel === 'resolveClipboard') {
        return ok({ status: 'ok', input: sampleInput() } satisfies ResolveResult)
      }
      if (channel === 'convert') {
        return ok({ status: 'ok', outputPath: '/home/user/photo.jpg' } satisfies ConvertResult)
      }
      if (channel === 'copyResult' || channel === 'reveal') return ok({ ok: true })
      return ok(null)
    })
    await press('fc-paste')
  }

  it('Enter converts the selected target', async () => {
    await pasteReady()
    c.setSelectedIndex(0)
    await press('fc-convert')
    expect(c.state.phase).toBe('done')
    expect(c.state.outputPath).toBe('/home/user/photo.jpg')
    expect(toast).toHaveBeenCalledWith(t('toast.converted'), { type: 'success' })
  })

  it('surfaces missing binaries', async () => {
    ipc.mockImplementation(async (target: string, channel: string) => {
      if (target === 'kernel' && channel === 'getExtensionTranslations') {
        return ok({ locale: 'en', dir: 'ltr', translations: enTranslations })
      }
      if (channel === 'resolveClipboard') {
        return ok({ status: 'ok', input: sampleInput() } satisfies ResolveResult)
      }
      if (channel === 'convert') {
        return ok({
          status: 'missing',
          missing: { program: 'magick', packages: ['imagemagick'] },
        } satisfies ConvertResult)
      }
      return ok(null)
    })
    await press('fc-paste')
    action('fc-navigate-pos').handler?.() // ↓ selects the first format
    await press('fc-convert')
    expect(c.state.phase).toBe('error')
    expect(c.state.missing?.program).toBe('magick')
    expect(action('fc-install').activeOn?.()).toBe(true)
  })

  it('navigates targets with arrow keys', async () => {
    await pasteReady()
    expect(c.state.selectedIndex).toBe(-1) // list focus rule: nothing selected yet
    expect(action('fc-convert').activeOn?.()).toBe(false)
    action('fc-navigate-pos').handler?.()
    expect(c.state.selectedIndex).toBe(0)
    action('fc-navigate-pos').handler?.()
    expect(c.state.selectedIndex).toBe(1)
    action('fc-navigate-neg').handler?.()
    action('fc-navigate-neg').handler?.()
    expect(c.state.selectedIndex).toBe(-1) // back to the omnibar
  })

  it('←/→ moves between pages of a multi-image batch', async () => {
    const paths = ['/a/1.png', '/a/2.png', '/a/3.png']
    ipc.mockImplementation(async (target: string, channel: string) => {
      if (target === 'kernel' && channel === 'getExtensionTranslations') {
        return ok({ locale: 'en', dir: 'ltr', translations: enTranslations })
      }
      if (channel === 'resolveClipboard') {
        return ok({
          status: 'ok',
          input: sampleInput({ path: paths[0], paths, thumbs: ['t1', 't2', 't3'] }),
        } satisfies ResolveResult)
      }
      return ok(null)
    })
    await press('fc-paste')
    expect(c.state.previewIndex).toBe(0)
    await press('fc-page-pos')
    expect(c.state.previewIndex).toBe(1)
    expect(c.state.preview?.kind === 'image' && c.state.preview.url).toBe('t2')
    await press('fc-page-pos')
    await press('fc-page-pos')
    expect(c.state.previewIndex).toBe(2) // clamps at the last page
    await press('fc-page-neg')
    expect(c.state.previewIndex).toBe(1)
    // Still works while a format row is selected.
    action('fc-navigate-pos').handler?.()
    expect(action('fc-page-pos').activeOn?.()).toBe(true)
    // While typing in the omnibar ←/→ belong to the text cursor.
    action('fc-navigate-neg').handler?.()
    c.setQuery('abc')
    expect(action('fc-page-pos').activeOn?.()).toBe(false)
  })

  it('←/→ is inactive for a single file', async () => {
    await pasteReady()
    expect(action('fc-page-pos').activeOn?.()).toBe(false)
  })
})
