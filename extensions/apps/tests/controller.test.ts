import { describe, it, expect, vi, beforeEach } from 'vitest'

const hoisted = vi.hoisted(async () => {
  const h = await import('@nuxyorg/extension-sdk/testing')
  h.setupDomGlobals({
    ipc: { invoke: vi.fn() },
    shell: {
      registerShellActions: vi.fn(),
      refreshShellActions: vi.fn(),
      controlOmniBar: vi.fn(),
      setSearchPlaceholder: vi.fn(),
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

import { flattenTranslations, type ShellAction } from '@nuxyorg/core'
import { windowKey } from '@nuxyorg/extension-sdk/testing'
import { AppsController, AUTO_SYNC_INTERVAL_MS, KEY_RELEASE_TIMEOUT_MS } from '../controller.ts'
import enLocale from '../locales/en.json'
import type { ListedApp, ListResult } from '../types.ts'

const EXT_ID = 'com.nuxy.apps'
const enTranslations = flattenTranslations(enLocale)

function makeApp(partial: Partial<ListedApp> & Pick<ListedApp, 'id' | 'name'>): ListedApp {
  return {
    genericName: null,
    categories: ['Network'],
    icon: partial.icon ?? partial.id,
    desktopPath: `/usr/share/applications/${partial.id}.desktop`,
    source: 'system',
    flatpakId: null,
    favorite: false,
    recentAt: null,
    ...partial,
  }
}

function listResult(apps: ListedApp[], categories = ['Network']): ListResult {
  return { apps, categories, section: 'all' }
}

function action(controller: AppsController, key: string): ShellAction | undefined {
  const actions = (
    vi.mocked(window.core!.shell!.registerShellActions).mock.calls.at(-1)?.[0] as
      | (() => ShellAction[])
      | null
  )?.()
  return actions?.find((a) => a.key === key && (!a.modifiers || a.modifiers.length === 0))
}

function actionById(controller: AppsController, id: string): ShellAction | undefined {
  const factory = vi.mocked(window.core!.shell!.registerShellActions).mock.calls.at(-1)?.[0] as
    | (() => ShellAction[])
    | null
    | undefined
  return factory?.().find((a) => a.id === id)
}

describe('AppsController', () => {
  let invokeMock: ReturnType<typeof vi.fn>
  let apps: ListedApp[]

  beforeEach(() => {
    vi.useFakeTimers()
    apps = [makeApp({ id: 'firefox', name: 'Firefox' }), makeApp({ id: 'mpv', name: 'mpv' })]
    invokeMock = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    invokeMock.mockReset()
    invokeMock.mockImplementation(async (_ext: string, channel: string) => {
      if (channel === 'getExtensionTranslations') {
        return { success: true, data: { locale: 'en', dir: 'ltr', translations: enTranslations } }
      }
      if (channel === 'list' || channel === 'refresh') {
        return { success: true, data: listResult(apps) }
      }
      if (channel === 'getIcons') {
        return { success: true, data: {} }
      }
      return { success: true, data: undefined }
    })

    vi.mocked(window.core!.shell!.registerShellActions).mockReset()
    vi.mocked(window.core!.window!.hide!).mockReset()
    ;(window as unknown as { UI: { toast: ReturnType<typeof vi.fn> } }).UI = {
      toast: vi.fn(),
    }
  })

  async function connect(): Promise<AppsController> {
    const controller = new AppsController(() => {})
    controller.connect()
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    return controller
  }

  it('loads apps on connect', async () => {
    const controller = await connect()
    expect(controller.state.apps.map((a) => a.id)).toEqual(['firefox', 'mpv'])
    expect(invokeMock).toHaveBeenCalledWith(
      EXT_ID,
      'list',
      expect.objectContaining({ query: '' }),
      expect.any(Object)
    )
    controller.disconnect()
  })

  it('loads icons after the app list', async () => {
    invokeMock.mockImplementation(async (_ext: string, channel: string) => {
      if (channel === 'getExtensionTranslations') {
        return { success: true, data: { locale: 'en', dir: 'ltr', translations: enTranslations } }
      }
      if (channel === 'list' || channel === 'refresh') {
        return { success: true, data: listResult(apps) }
      }
      if (channel === 'getIcons') {
        return { success: true, data: { firefox: 'data:image/png;base64,AA==' } }
      }
      return { success: true, data: undefined }
    })
    const controller = await connect()
    await Promise.resolve()
    await Promise.resolve()
    expect(controller.state.iconUrls.firefox).toBe('data:image/png;base64,AA==')
    expect(invokeMock.mock.calls.some((c) => c[1] === 'getIcons')).toBe(true)
    controller.disconnect()
  })

  it('opens the selected app and hides the window', async () => {
    const controller = await connect()
    controller.setSelectedIndex(0)
    await controller.handleOpen(controller.selectedApp!)
    expect(invokeMock).toHaveBeenCalledWith(EXT_ID, 'launch', { id: 'firefox' }, expect.any(Object))
    expect(window.core!.window!.hide).toHaveBeenCalled()
    controller.disconnect()
  })

  it('toggles favorite via Ctrl+P action', async () => {
    const controller = await connect()
    controller.setSelectedIndex(0)
    const fav = actionById(controller, 'apps-favorite')!
    await fav.handler?.()
    expect(invokeMock.mock.calls.some((c) => c[1] === 'toggleFavorite')).toBe(true)
    controller.disconnect()
  })

  it('hold-Delete waits for key release before uninstall', async () => {
    const controller = await connect()
    controller.setSelectedIndex(0)
    const del = actionById(controller, 'apps-uninstall')!
    expect(del.trigger).toBe('hold')

    windowKey('keydown', 'Delete')
    del.handler?.()
    await vi.advanceTimersByTimeAsync(0)
    expect(invokeMock.mock.calls.some((c) => c[1] === 'uninstall')).toBe(false)

    windowKey('keyup', 'Delete')
    await vi.advanceTimersByTimeAsync(0)
    expect(invokeMock).toHaveBeenCalledWith(
      EXT_ID,
      'uninstall',
      { id: 'firefox' },
      expect.any(Object)
    )
    expect(window.UI.toast).toHaveBeenCalled()
    controller.disconnect()
  })

  it('hold-Delete still uninstalls after the release timeout', async () => {
    const controller = await connect()
    controller.setSelectedIndex(1)
    actionById(controller, 'apps-uninstall')!.handler?.()
    await vi.advanceTimersByTimeAsync(KEY_RELEASE_TIMEOUT_MS)
    expect(invokeMock).toHaveBeenCalledWith(EXT_ID, 'uninstall', { id: 'mpv' }, expect.any(Object))
    controller.disconnect()
  })

  describe('auto-sync while Apps is open', () => {
    const softRefreshCalls = () =>
      invokeMock.mock.calls.filter(
        (c) => c[1] === 'refresh' && (c[2] as { soft?: boolean } | undefined)?.soft === true
      )

    beforeEach(() => {
      ;(document as unknown as { hasFocus: () => boolean }).hasFocus = () => true
    })

    it('soft-rescans in the background after the first list', async () => {
      const controller = await connect()
      await vi.advanceTimersByTimeAsync(0)
      expect(softRefreshCalls()).toHaveLength(1)
      controller.disconnect()
    })

    it('soft-rescans when the window regains focus and keeps loaded icons', async () => {
      const controller = await connect()
      await vi.advanceTimersByTimeAsync(0)
      controller.store.setState({ iconUrls: { firefox: 'data:image/png;base64,AA==' } })
      invokeMock.mockClear()

      window.dispatchEvent(new Event('focus'))
      await vi.advanceTimersByTimeAsync(0)

      expect(softRefreshCalls()).toHaveLength(1)
      expect(controller.state.iconUrls.firefox).toBe('data:image/png;base64,AA==')
      controller.disconnect()
    })

    it('drops an uninstalled app on the next sync', async () => {
      const controller = await connect()
      await vi.advanceTimersByTimeAsync(0)
      apps = apps.filter((a) => a.id !== 'mpv')

      window.dispatchEvent(new Event('focus'))
      await vi.advanceTimersByTimeAsync(0)

      expect(controller.state.apps.map((a) => a.id)).toEqual(['firefox'])
      controller.disconnect()
    })

    it('rescans periodically only while the window has focus', async () => {
      const controller = await connect()
      await vi.advanceTimersByTimeAsync(0)
      invokeMock.mockClear()

      await vi.advanceTimersByTimeAsync(AUTO_SYNC_INTERVAL_MS)
      expect(softRefreshCalls()).toHaveLength(1)
      ;(document as unknown as { hasFocus: () => boolean }).hasFocus = () => false
      await vi.advanceTimersByTimeAsync(AUTO_SYNC_INTERVAL_MS)
      expect(softRefreshCalls()).toHaveLength(1)
      controller.disconnect()
    })

    it('stops syncing after disconnect', async () => {
      const controller = await connect()
      await vi.advanceTimersByTimeAsync(0)
      controller.disconnect()
      invokeMock.mockClear()

      window.dispatchEvent(new Event('focus'))
      await vi.advanceTimersByTimeAsync(AUTO_SYNC_INTERVAL_MS * 2)
      expect(softRefreshCalls()).toHaveLength(0)
    })
  })

  it('Ctrl+R refreshes the catalog', async () => {
    const controller = await connect()
    await actionById(controller, 'apps-refresh')!.handler?.()
    expect(invokeMock.mock.calls.some((c) => c[1] === 'refresh')).toBe(true)
    controller.disconnect()
  })

  it('selects a sidebar section and reloads the list', async () => {
    const controller = await connect()
    controller.selectSection('favorites', { focusList: true })
    await Promise.resolve()
    await Promise.resolve()
    expect(controller.state.section).toBe('favorites')
    expect(controller.state.focus).toBe('list')
    expect(invokeMock).toHaveBeenCalledWith(
      EXT_ID,
      'list',
      expect.objectContaining({ section: 'favorites' }),
      expect.any(Object)
    )
    controller.disconnect()
  })

  it('keeps the cached All list when returning from another section', async () => {
    const allApps = [
      makeApp({ id: 'cursor', name: 'Cursor', favorite: true }),
      makeApp({ id: 'alacritty', name: 'Alacritty' }),
    ]
    const favApps: ListedApp[] = []
    invokeMock.mockImplementation(async (_ext: string, channel: string, payload?: unknown) => {
      if (channel === 'getExtensionTranslations') {
        return { success: true, data: { locale: 'en', dir: 'ltr', translations: enTranslations } }
      }
      if (channel === 'list' || channel === 'refresh') {
        const section = (payload as { section?: string } | null)?.section ?? 'all'
        const data =
          section === 'favorites' ? listResult(favApps) : listResult(allApps, ['Network'])
        return { success: true, data: { ...data, section } }
      }
      if (channel === 'getIcons') return { success: true, data: {} }
      return { success: true, data: undefined }
    })

    const controller = await connect()
    expect(controller.state.apps.map((a) => a.id)).toEqual(['cursor', 'alacritty'])

    controller.selectSection('favorites')
    await Promise.resolve()
    await Promise.resolve()
    expect(controller.state.apps).toEqual([])

    // Returning to All must paint the cached favourites-first order immediately —
    // not flash an empty / A–Z list while list IPC is in flight.
    controller.selectSection('all')
    expect(controller.state.apps.map((a) => a.id)).toEqual(['cursor', 'alacritty'])
    expect(controller.state.loading).toBe(false)
    controller.disconnect()
  })

  it('ignores a stale list response from a previous section', async () => {
    let releaseNetwork!: () => void
    const networkPending = new Promise<void>((resolve) => {
      releaseNetwork = resolve
    })
    const networkReply = {
      success: true as const,
      data: listResult([makeApp({ id: 'alacritty', name: 'Alacritty' })], ['Network']),
    }
    invokeMock.mockImplementation(async (_ext: string, channel: string, payload?: unknown) => {
      if (channel === 'getExtensionTranslations') {
        return { success: true, data: { locale: 'en', dir: 'ltr', translations: enTranslations } }
      }
      if (channel === 'list' || channel === 'refresh') {
        const section = (payload as { section?: string } | null)?.section ?? 'all'
        if (section === 'Network') {
          await networkPending
          return networkReply
        }
        if (section === 'all') {
          return {
            success: true,
            data: listResult([
              makeApp({ id: 'cursor', name: 'Cursor', favorite: true }),
              makeApp({ id: 'alacritty', name: 'Alacritty' }),
            ]),
          }
        }
        return { success: true, data: listResult([]) }
      }
      if (channel === 'getIcons') return { success: true, data: {} }
      return { success: true, data: undefined }
    })

    const controller = await connect()
    controller.selectSection('Network')
    controller.selectSection('all')
    await Promise.resolve()
    await Promise.resolve()
    expect(controller.state.apps.map((a) => a.id)).toEqual(['cursor', 'alacritty'])

    releaseNetwork()
    await Promise.resolve()
    await Promise.resolve()
    expect(controller.state.section).toBe('all')
    expect(controller.state.apps.map((a) => a.id)).toEqual(['cursor', 'alacritty'])
    controller.disconnect()
  })

  it('records which way the apps panel should slide', async () => {
    const controller = await connect()
    expect(controller.state.slideDir).toBeNull()
    // Favourites is above All in the rail → slide up (-1)
    controller.selectSection('favorites')
    expect(controller.state.slideDir).toBe(-1)
    controller.clearSlideDir()
    expect(controller.state.slideDir).toBeNull()
    // Network is below All → slide down (1)
    controller.selectSection('Network')
    expect(controller.state.slideDir).toBe(1)
    controller.selectSection('Network')
    expect(controller.state.slideDir).toBeNull()
    controller.disconnect()
  })

  it('moves focus between sidebar and list with arrow actions', async () => {
    const controller = await connect()
    controller.setSelectedIndex(0)
    actionById(controller, 'apps-focus-sidebar')!.handler?.()
    expect(controller.state.focus).toBe('sidebar')
    actionById(controller, 'apps-focus-list')!.handler?.()
    expect(controller.state.focus).toBe('list')
    controller.disconnect()
  })

  it('registers Enter open action when a row is selected', async () => {
    const controller = await connect()
    expect(action(controller, 'Enter')?.activeOn?.()).toBe(false)
    controller.setSelectedIndex(0)
    expect(action(controller, 'Enter')?.activeOn?.()).toBe(true)
    controller.disconnect()
  })
})
