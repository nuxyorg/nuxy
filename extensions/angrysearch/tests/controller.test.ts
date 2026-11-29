import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const hoisted = vi.hoisted(async () => {
  const h = await import('@nuxyorg/extension-sdk/testing')
  h.setupDomGlobals({
    ipc: { invoke: vi.fn() },
    shell: {
      registerShellActions: vi.fn(),
      refreshShellActions: vi.fn(),
      setSearchPlaceholder: vi.fn(),
      setOmniBarPortal: vi.fn(),
    },
    window: { hide: vi.fn() },
    events: { on: vi.fn(() => () => {}) },
  })
  return h
})

vi.mock('@nuxyorg/core', async () => {
  const actual = await vi.importActual<typeof import('@nuxyorg/core')>('@nuxyorg/core')
  return (await hoisted).createNuxyCoreMock(actual as Record<string, unknown>)
})

import { flattenTranslations, flattenShellActions, render } from '@nuxyorg/core'
import { AngrysearchController } from '../controller.ts'
import enLocale from '../locales/en.json'
import type { AngrysearchItem } from '../types.ts'

const enTranslations = flattenTranslations(enLocale)

function makeItem(overrides: Partial<AngrysearchItem> = {}): AngrysearchItem {
  return {
    id: 'angry-/home/user/file.txt',
    title: 'file.txt',
    subtitle: '/home/user/file.txt',
    value: '/home/user/file.txt',
    isDir: false,
    ...overrides,
  }
}

describe('AngrysearchController', () => {
  let ipcInvoke: ReturnType<typeof vi.fn>

  beforeEach(async () => {
    await hoisted
    ipcInvoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    ipcInvoke.mockReset()
    ipcInvoke.mockImplementation(async (_extId: string, channel: string) => {
      if (channel === 'getExtensionTranslations') {
        return { success: true, data: { locale: 'en', dir: 'ltr', translations: enTranslations } }
      }
      if (channel === 'getStatus') {
        return { success: true, data: { isUpdating: false, lastUpdate: null, exists: false } }
      }
      return { success: true, data: undefined }
    })
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('loads initial db status on connect', async () => {
    const controller = new AngrysearchController(() => {})
    controller.connect()
    await vi.runAllTimersAsync()
    expect(controller.state.status).toEqual({
      isUpdating: false,
      lastUpdate: null,
      exists: false,
    })
    controller.disconnect()
  })

  it('polls status on connect when the database is already updating', async () => {
    ipcInvoke.mockImplementation(async (_extId: string, channel: string) => {
      if (channel === 'getExtensionTranslations') {
        return { success: true, data: { locale: 'en', dir: 'ltr', translations: enTranslations } }
      }
      if (channel === 'getStatus') {
        return { success: true, data: { isUpdating: true, lastUpdate: null, exists: false } }
      }
      return { success: true, data: undefined }
    })

    const controller = new AngrysearchController(() => {})
    controller.connect()
    await vi.advanceTimersByTimeAsync(0)
    expect(controller.state.status?.isUpdating).toBe(true)

    ipcInvoke.mockImplementation(async (_extId: string, channel: string) => {
      if (channel === 'getStatus') {
        return {
          success: true,
          data: { isUpdating: false, lastUpdate: '2026-06-21T00:00:00.000Z', exists: true },
        }
      }
      return { success: true, data: undefined }
    })

    await vi.advanceTimersByTimeAsync(2000)
    expect(controller.state.status?.isUpdating).toBe(false)
    controller.disconnect()
  })

  describe('setQuery', () => {
    it('does not search when query is shorter than 3 characters', async () => {
      const controller = new AngrysearchController(() => {})
      controller.connect()
      await vi.runAllTimersAsync()
      ipcInvoke.mockClear()

      controller.setQuery('ab')
      await vi.runAllTimersAsync()

      expect(ipcInvoke).not.toHaveBeenCalledWith(
        'com.nuxy.angrysearch',
        'search',
        expect.anything()
      )
      expect(controller.state.items).toEqual([])
      controller.disconnect()
    })

    it('debounces and searches for queries >= 3 characters', async () => {
      const controller = new AngrysearchController(() => {})
      controller.connect()
      await vi.runAllTimersAsync()
      ipcInvoke.mockClear()
      ipcInvoke.mockImplementation(async (_extId: string, channel: string) => {
        if (channel === 'search') {
          return { success: true, data: { items: [makeItem()] } }
        }
        return { success: true, data: undefined }
      })

      controller.setQuery('foo')
      await vi.runAllTimersAsync()

      expect(ipcInvoke).toHaveBeenCalledWith(
        'com.nuxy.angrysearch',
        'search',
        {
          query: 'foo',
          regex: false,
        },
        { callerExtId: 'com.nuxy.angrysearch' }
      )
      expect(controller.state.items).toEqual([makeItem()])
      expect(controller.state.selectedIndex).toBe(0)
      controller.disconnect()
    })

    it('resets items to empty on a failed search', async () => {
      const controller = new AngrysearchController(() => {})
      controller.connect()
      await vi.runAllTimersAsync()
      ipcInvoke.mockImplementation(async (_extId: string, channel: string) => {
        if (channel === 'search') {
          return { success: false, error: 'boom' }
        }
        return { success: true, data: undefined }
      })

      controller.setQuery('foo')
      await vi.runAllTimersAsync()

      expect(controller.state.items).toEqual([])
      controller.disconnect()
    })
  })

  describe('setRegexMode', () => {
    it('re-runs the search with regex: true when toggled on', async () => {
      const controller = new AngrysearchController(() => {})
      controller.connect()
      await vi.runAllTimersAsync()
      controller.setQuery('foo')
      await vi.runAllTimersAsync()
      ipcInvoke.mockClear()

      controller.setRegexMode(true)
      await vi.runAllTimersAsync()

      expect(controller.state.regexMode).toBe(true)
      expect(ipcInvoke).toHaveBeenCalledWith(
        'com.nuxy.angrysearch',
        'search',
        {
          query: 'foo',
          regex: true,
        },
        { callerExtId: 'com.nuxy.angrysearch' }
      )
      controller.disconnect()
    })

    it('shows a regex badge in the omnibar portal while regex mode is on', async () => {
      const setPortal = window.core!.shell!.setOmniBarPortal as ReturnType<typeof vi.fn>
      setPortal.mockClear()
      const controller = new AngrysearchController(() => {})
      controller.connect()
      await vi.runAllTimersAsync()

      controller.setRegexMode(true)
      const host = setPortal.mock.lastCall?.[0] as { tagName: string } | null
      expect(host?.tagName).toBe('SPAN')
      expect(render).toHaveBeenLastCalledWith(expect.anything(), host)

      controller.setRegexMode(false)
      expect(setPortal).toHaveBeenLastCalledWith(null)
      controller.disconnect()
    })

    it('clears the omnibar portal on disconnect', async () => {
      const setPortal = window.core!.shell!.setOmniBarPortal as ReturnType<typeof vi.fn>
      const controller = new AngrysearchController(() => {})
      controller.connect()
      await vi.runAllTimersAsync()
      controller.setRegexMode(true)
      setPortal.mockClear()

      controller.disconnect()
      expect(setPortal).toHaveBeenCalledWith(null)
    })
  })

  describe('handleOpen / handleOpenLocation', () => {
    it('invokes openFile and hides the window', async () => {
      const controller = new AngrysearchController(() => {})
      controller.connect()
      await vi.runAllTimersAsync()
      ipcInvoke.mockClear()

      controller.handleOpen(makeItem())
      await vi.runAllTimersAsync()

      expect(ipcInvoke).toHaveBeenCalledWith(
        'com.nuxy.angrysearch',
        'openFile',
        '/home/user/file.txt',
        { callerExtId: 'com.nuxy.angrysearch' }
      )
      expect(window.core!.window!.hide).toHaveBeenCalled()
      controller.disconnect()
    })

    it('invokes openLocation and hides the window', async () => {
      const controller = new AngrysearchController(() => {})
      controller.connect()
      await vi.runAllTimersAsync()
      ipcInvoke.mockClear()

      controller.handleOpenLocation(makeItem())
      await vi.runAllTimersAsync()

      expect(ipcInvoke).toHaveBeenCalledWith(
        'com.nuxy.angrysearch',
        'openLocation',
        '/home/user/file.txt',
        { callerExtId: 'com.nuxy.angrysearch' }
      )
      expect(window.core!.window!.hide).toHaveBeenCalled()
      controller.disconnect()
    })
  })

  describe('triggerUpdate', () => {
    it('invokes updateDatabase and marks status as updating', async () => {
      const controller = new AngrysearchController(() => {})
      controller.connect()
      await vi.runAllTimersAsync()

      controller.triggerUpdate()
      await vi.advanceTimersByTimeAsync(0)

      expect(ipcInvoke).toHaveBeenCalledWith('com.nuxy.angrysearch', 'updateDatabase', undefined, {
        callerExtId: 'com.nuxy.angrysearch',
      })
      expect(controller.state.status?.isUpdating).toBe(true)
      controller.disconnect()
    })

    it('polls getStatus until isUpdating flips back to false', async () => {
      const controller = new AngrysearchController(() => {})
      controller.connect()
      await vi.runAllTimersAsync()

      controller.triggerUpdate()
      await vi.advanceTimersByTimeAsync(0)
      expect(controller.state.status?.isUpdating).toBe(true)

      ipcInvoke.mockImplementation(async (_extId: string, channel: string) => {
        if (channel === 'getStatus') {
          return {
            success: true,
            data: { isUpdating: false, lastUpdate: '2026-06-21T00:00:00.000Z', exists: true },
          }
        }
        return { success: true, data: undefined }
      })

      await vi.advanceTimersByTimeAsync(2000)

      expect(controller.state.status?.isUpdating).toBe(false)
      expect(controller.state.status?.exists).toBe(true)
      controller.disconnect()
    })

    it('stops polling getStatus after disconnect', async () => {
      const controller = new AngrysearchController(() => {})
      controller.connect()
      await vi.runAllTimersAsync()

      controller.triggerUpdate()
      await vi.advanceTimersByTimeAsync(0)
      controller.disconnect()
      ipcInvoke.mockClear()

      await vi.advanceTimersByTimeAsync(10000)

      expect(ipcInvoke).not.toHaveBeenCalledWith(
        'com.nuxy.angrysearch',
        'getStatus',
        expect.anything()
      )
    })
  })

  describe('getKeyActions', () => {
    it('registers navigate, open, openLocation, toggleRegex and updateDatabase actions', async () => {
      const controller = new AngrysearchController(() => {})
      controller.connect()
      await vi.runAllTimersAsync()

      const actions = controller.getKeyActions()
      const ids = actions.map((a) => a.id)
      expect(ids).toEqual(
        expect.arrayContaining([
          'angrysearch-navigate',
          'angrysearch-open',
          'angrysearch-open-location',
          'angrysearch-toggle-regex',
          'angrysearch-update-database',
        ])
      )
      expect(flattenShellActions(actions).map((a) => a.id)).toEqual(
        expect.arrayContaining(['angrysearch-navigate-neg', 'angrysearch-navigate-pos'])
      )
      controller.disconnect()
    })

    it('open and openLocation are inactive when nothing is selected', async () => {
      const controller = new AngrysearchController(() => {})
      controller.connect()
      await vi.runAllTimersAsync()

      const actions = controller.getKeyActions()
      const open = actions.find((a) => a.id === 'angrysearch-open')
      const openLocation = actions.find((a) => a.id === 'angrysearch-open-location')
      expect(open?.activeOn?.()).toBe(false)
      expect(openLocation?.activeOn?.()).toBe(false)
      controller.disconnect()
    })
  })

  it('→ enters an overflowing preview panel; ↑↓ scroll it, ← returns, another row resets', async () => {
    const controller = new AngrysearchController(() => {})
    controller.connect()
    await vi.runAllTimersAsync()
    controller.store.setState({
      items: [makeItem({ id: 'a', value: '/a' }), makeItem({ id: 'b', value: '/b' })],
    })
    controller.setSelectedIndex(0)
    controller.detailPanel.setEl({
      scrollHeight: 900,
      clientHeight: 200,
      scrollTop: 0,
    } as unknown as HTMLElement)
    const find = (id: string) =>
      flattenShellActions(controller.getKeyActions()).find((a) => a.id === id)!
    expect(find('angrysearch-focus-detail-arrow').activeOn!()).toBe(true)
    find('angrysearch-focus-detail-arrow').handler!()
    expect(controller.state.detailFocused).toBe(true)
    expect(find('angrysearch-navigate-pos').activeOn!()).toBe(false)
    expect(find('angrysearch-scroll-pos').activeOn!()).toBe(true)
    find('angrysearch-blur-detail').handler!()
    expect(controller.state.detailFocused).toBe(false)
    find('angrysearch-focus-detail-arrow').handler!()
    controller.setSelectedIndex(1)
    expect(controller.state.detailFocused).toBe(false)
    controller.disconnect()
  })

  it('clears keyboard registration on disconnect', async () => {
    const controller = new AngrysearchController(() => {})
    controller.connect()
    await vi.runAllTimersAsync()
    controller.disconnect()
    expect(window.core!.shell!.registerShellActions).toHaveBeenCalledWith(null)
  })

  describe('preview', () => {
    const fileA = makeItem()
    const fileB = makeItem({
      id: 'angry-/home/user/b.png',
      title: 'b.png',
      subtitle: '/home/user/b.png',
      value: '/home/user/b.png',
    })
    const fileC = makeItem({
      id: 'angry-/home/user/c.md',
      title: 'c.md',
      subtitle: '/home/user/c.md',
      value: '/home/user/c.md',
    })

    function previewFor(path: string) {
      return {
        path,
        kind: 'text',
        size: 1,
        mtimeMs: 0,
        text: path,
        truncated: false,
        language: 'text',
      }
    }

    function previewCalls(): string[] {
      return ipcInvoke.mock.calls
        .filter((c) => c[1] === 'preview')
        .map((c) => (c[2] as { path: string }).path)
    }

    async function setup(
      items = [fileA, fileB, fileC],
      preview: (payload: unknown) => Promise<unknown> = async (payload) => ({
        success: true,
        data: previewFor((payload as { path: string }).path),
      })
    ): Promise<AngrysearchController> {
      ipcInvoke.mockImplementation(async (_extId: string, channel: string, payload: unknown) => {
        if (channel === 'search') return { success: true, data: { items } }
        if (channel === 'preview') return preview(payload)
        return { success: true, data: undefined }
      })
      const controller = new AngrysearchController(() => {})
      controller.connect()
      controller.setQuery('foo')
      await vi.runAllTimersAsync()
      return controller
    }

    it('loads the preview of the first result once results arrive', async () => {
      const controller = await setup()
      expect(previewCalls()).toEqual([fileA.value])
      expect(controller.state.preview).toEqual(previewFor(fileA.value))
      controller.disconnect()
    })

    it('exposes the selected item', async () => {
      const controller = await setup()
      expect(controller.selectedItem).toEqual(fileA)
      controller.setSelectedIndex(2)
      expect(controller.selectedItem).toEqual(fileC)
      controller.disconnect()
    })

    it('debounces rapid navigation and only fetches the final selection', async () => {
      const controller = await setup()
      ipcInvoke.mockClear()
      controller.setSelectedIndex(1)
      await vi.advanceTimersByTimeAsync(20)
      controller.setSelectedIndex(2)
      await vi.runAllTimersAsync()
      expect(previewCalls()).toEqual([fileC.value])
      expect(controller.state.preview).toEqual(previewFor(fileC.value))
      controller.disconnect()
    })

    it('clears a stale preview immediately when the selection moves', async () => {
      const controller = await setup()
      controller.setSelectedIndex(1)
      expect(controller.state.preview).toBeNull()
      controller.disconnect()
    })

    it('serves a previously loaded path from cache without refetching', async () => {
      const controller = await setup()
      controller.setSelectedIndex(1)
      await vi.runAllTimersAsync()
      ipcInvoke.mockClear()
      controller.setSelectedIndex(0)
      expect(controller.state.preview).toEqual(previewFor(fileA.value))
      await vi.runAllTimersAsync()
      expect(previewCalls()).toEqual([])
      controller.disconnect()
    })

    it('ignores a response that arrives after the selection moved on', async () => {
      let release: (() => void) | null = null
      const controller = await setup(undefined, async (payload) => {
        const { path } = payload as { path: string }
        if (path === fileB.value) await new Promise<void>((r) => (release = r))
        return { success: true, data: previewFor(path) }
      })
      controller.setSelectedIndex(1)
      await vi.advanceTimersByTimeAsync(500)
      controller.setSelectedIndex(2)
      await vi.runAllTimersAsync()
      release!()
      await vi.runAllTimersAsync()
      expect(controller.state.preview).toEqual(previewFor(fileC.value))
      controller.disconnect()
    })

    it('leaves the preview empty when loading fails', async () => {
      const controller = await setup(undefined, async () => ({ success: false, error: 'nope' }))
      expect(controller.state.preview).toBeNull()
      controller.disconnect()
    })

    it('offers "preview anyway" only for a forceable preview and loads it forced', async () => {
      const tooLarge = {
        path: fileA.value,
        kind: 'none',
        reason: 'tooLarge',
        size: 50,
        mtimeMs: 0,
        isDir: false,
        forceable: true,
      }
      const forced = { path: fileA.value, kind: 'image', size: 50, mtimeMs: 0, dataUrl: 'data:x' }
      const controller = await setup(undefined, async (payload: unknown) => {
        const p = payload as { path: string; force?: boolean }
        if (p.path !== fileA.value) return { success: true, data: previewFor(p.path) }
        return { success: true, data: p.force ? forced : tooLarge }
      })
      const action = () =>
        controller.getKeyActions().find((a) => a.id === 'angrysearch-preview-anyway')
      expect(action()?.showInMenu).toBe(true)
      expect(action()?.activeOn?.()).toBe(true)

      action()!.handler!()
      await vi.runAllTimersAsync()
      expect(ipcInvoke).toHaveBeenCalledWith(
        'com.nuxy.angrysearch',
        'preview',
        { path: fileA.value, force: true },
        { callerExtId: 'com.nuxy.angrysearch' }
      )
      expect(controller.state.preview).toEqual(forced)
      expect(action()?.activeOn?.()).toBe(false)

      // Served from cache when coming back to it.
      controller.setSelectedIndex(1)
      await vi.runAllTimersAsync()
      controller.setSelectedIndex(0)
      expect(controller.state.preview).toEqual(forced)
      controller.disconnect()
    })

    it('keeps "preview anyway" inactive for ordinary previews', async () => {
      const controller = await setup()
      const action = controller.getKeyActions().find((a) => a.id === 'angrysearch-preview-anyway')
      expect(action?.activeOn?.()).toBe(false)
      controller.disconnect()
    })

    it('clears the preview when the results go away', async () => {
      const controller = await setup()
      controller.setQuery('fo')
      await vi.runAllTimersAsync()
      expect(controller.selectedItem).toBeNull()
      expect(controller.state.preview).toBeNull()
      controller.disconnect()
    })
  })
})
