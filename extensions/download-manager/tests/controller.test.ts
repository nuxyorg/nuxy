import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const hoisted = vi.hoisted(async () => {
  const h = await import('@nuxyorg/extension-sdk/testing')
  h.setupDomGlobals({
    ipc: { invoke: vi.fn() },
    shell: {
      registerShellActions: vi.fn(),
      refreshShellActions: vi.fn(),
      controlOmniBar: vi.fn(),
      setSearchPlaceholder: vi.fn(),
      setShellResetPaused: vi.fn(),
    },
    window: {
      setBlurSuppressed: vi.fn(),
      setBlurSuppressedSync: vi.fn().mockResolvedValue({ suppressed: true }),
      clearBlurSuppressed: vi.fn(),
    },
    events: { on: vi.fn(() => () => {}) },
  })
  return h
})

vi.mock('@nuxyorg/core', async () => {
  const actual = await vi.importActual<typeof import('@nuxyorg/core')>('@nuxyorg/core')
  return (await hoisted).createNuxyCoreMock(actual as Record<string, unknown>)
})

import { flattenTranslations, flattenShellActions } from '@nuxyorg/core'
import type { DownloadItem } from '../types.ts'
import { DownloadManagerController } from '../controller.ts'
import enLocale from '../locales/en.json'

const enTranslations = flattenTranslations(enLocale)

function makeItem(overrides: Partial<DownloadItem> = {}): DownloadItem {
  return {
    id: 'd1',
    url: 'https://example.com/file.iso',
    fileName: 'file.iso',
    filePath: '/home/user/Downloads/file.iso',
    status: 'downloading',
    bytesDownloaded: 0,
    totalBytes: null,
    speedBps: 0,
    error: null,
    createdAt: '2024-01-01T00:00:00.000Z',
    updatedAt: '2024-01-01T00:00:00.000Z',
    thumbnail: null,
    ...overrides,
  }
}

function mockInvoke(impl: (channel: string, payload?: unknown) => unknown): void {
  const ipcInvoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
  ipcInvoke.mockImplementation(async (_extId: string, channel: string, payload?: unknown) => {
    // BaseExtensionController's translator fetches its own i18n data on
    // construction via kernel.getExtensionTranslations — stub it as resolved
    // immediately so it doesn't keep scheduling unrelated retry timers that
    // would otherwise interfere with assertions about this extension's own
    // polling interval.
    if (channel === 'getExtensionTranslations') {
      return { success: true, data: { locale: 'en', dir: 'ltr', translations: enTranslations } }
    }
    try {
      return { success: true, data: await impl(channel, payload) }
    } catch (err) {
      return { success: false, error: (err as Error).message }
    }
  })
}

describe('DownloadManagerController', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    ;(window.core!.ipc!.invoke as ReturnType<typeof vi.fn>).mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('loads the list on connect', async () => {
    mockInvoke((channel) => (channel === 'list' ? [makeItem()] : null))

    const controller = new DownloadManagerController(() => {})
    controller.connect()
    await vi.runOnlyPendingTimersAsync()

    expect(controller.state.items).toHaveLength(1)
    expect(controller.state.items[0].id).toBe('d1')
    controller.disconnect()
  })

  it('refreshes the list on a polling interval while connected', async () => {
    let calls = 0
    mockInvoke((channel) => {
      if (channel !== 'list') return null
      calls += 1
      return calls === 1 ? [] : [makeItem()]
    })

    const controller = new DownloadManagerController(() => {})
    controller.connect()
    // Flush only the immediate refresh()'s microtasks here, not the full
    // 1000ms interval — vi.runOnlyPendingTimersAsync() would also fire the
    // freshly-registered poll interval's first tick in this same flush.
    await vi.advanceTimersByTimeAsync(0)
    expect(controller.state.items).toHaveLength(0)

    await vi.advanceTimersByTimeAsync(1000)
    expect(controller.state.items).toHaveLength(1)

    controller.disconnect()
  })

  it('stops polling after disconnect', async () => {
    const ipcInvoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    mockInvoke((channel) => (channel === 'list' ? [] : null))

    const controller = new DownloadManagerController(() => {})
    controller.connect()
    await vi.runOnlyPendingTimersAsync()
    controller.disconnect()

    ipcInvoke.mockClear()
    await vi.advanceTimersByTimeAsync(5000)
    expect(ipcInvoke).not.toHaveBeenCalled()
  })

  it('addUrl propagates errors from the backend without crashing', async () => {
    mockInvoke((channel) => {
      if (channel === 'add') throw new Error('Invalid URL')
      return channel === 'list' ? [] : null
    })

    const controller = new DownloadManagerController(() => {})
    controller.connect()
    await vi.runOnlyPendingTimersAsync()

    await expect(controller.addUrl('not-a-url')).rejects.toThrow('Invalid URL')
    controller.disconnect()
  })

  it('addUrl calls the add channel and refreshes the list', async () => {
    let added: DownloadItem | null = null
    mockInvoke((channel, payload) => {
      if (channel === 'add') {
        added = makeItem({ url: (payload as { url: string }).url })
        return added
      }
      return added ? [added] : []
    })

    const controller = new DownloadManagerController(() => {})
    controller.connect()
    await vi.runOnlyPendingTimersAsync()

    await controller.addUrl('https://example.com/file.iso')
    expect(controller.state.items).toHaveLength(1)
    controller.disconnect()
  })

  it('filters items by file name when a query is set', async () => {
    mockInvoke((channel) =>
      channel === 'list'
        ? [
            makeItem({ id: 'd1', fileName: 'movie.mkv' }),
            makeItem({ id: 'd2', fileName: 'song.mp3' }),
          ]
        : null
    )

    const controller = new DownloadManagerController(() => {})
    controller.connect()
    await vi.runOnlyPendingTimersAsync()

    expect(controller.filteredItems).toHaveLength(2)

    controller.setQuery('mov')
    expect(controller.filteredItems).toHaveLength(1)
    expect(controller.filteredItems[0].id).toBe('d1')
    expect(controller.state.selectedIndex).toBe(-1)

    controller.setQuery('')
    expect(controller.filteredItems).toHaveLength(2)
    controller.disconnect()
  })

  it('pause/resume/cancel/remove call their respective channels with the item id', async () => {
    const calledChannels: string[] = []
    mockInvoke((channel) => {
      calledChannels.push(channel)
      return channel === 'list' ? [makeItem()] : null
    })

    const controller = new DownloadManagerController(() => {})
    controller.connect()
    await vi.runOnlyPendingTimersAsync()

    await controller.pause('d1')
    await controller.resume('d1')
    await controller.cancel('d1')
    await controller.remove('d1')

    expect(calledChannels).toContain('pause')
    expect(calledChannels).toContain('resume')
    expect(calledChannels).toContain('cancel')
    expect(calledChannels).toContain('remove')
    controller.disconnect()
  })

  describe('applyDeeplinkPath', () => {
    it('queues a download from an "add?url=..." path and reports success', async () => {
      mockInvoke((channel) => (channel === 'add' ? makeItem() : channel === 'list' ? [] : null))

      const controller = new DownloadManagerController(() => {})
      const applied = await controller.applyDeeplinkPath(
        'add?url=https%3A%2F%2Fexample.com%2Ffile.iso',
        'internal'
      )
      expect(applied).toBe(true)
    })

    it('returns false for a path that is not the "add" shape, without calling add', async () => {
      const ipcInvoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
      mockInvoke(() => null)

      const controller = new DownloadManagerController(() => {})
      const applied = await controller.applyDeeplinkPath('not-add', 'internal')

      expect(applied).toBe(false)
      expect(ipcInvoke).not.toHaveBeenCalledWith(
        'com.nuxy.download-manager',
        'add',
        expect.anything()
      )
    })

    it('is idempotent — calling twice with the same path only queues once', async () => {
      let addCalls = 0
      mockInvoke((channel) => {
        if (channel === 'add') {
          addCalls += 1
          return makeItem()
        }
        return channel === 'list' ? [] : null
      })

      const controller = new DownloadManagerController(() => {})
      await controller.applyDeeplinkPath('add?url=https://example.com/file.iso', 'internal')
      await controller.applyDeeplinkPath('add?url=https://example.com/file.iso', 'internal')

      expect(addCalls).toBe(1)
    })

    it('queues every item of a batch "add?urls=..." path', async () => {
      const added: Array<{ url: string; fileName?: string }> = []
      mockInvoke((channel, payload) => {
        if (channel === 'getConfirmMode') return 'never'
        if (channel === 'add') {
          added.push(payload as { url: string; fileName?: string })
          return makeItem()
        }
        return channel === 'list' ? [] : null
      })

      const controller = new DownloadManagerController(() => {})
      const urls = encodeURIComponent('https://x.test/1.torrent\nhttps://x.test/2.torrent')
      const names = encodeURIComponent('1.torrent\n2.torrent')
      expect(
        await controller.applyDeeplinkPath(`add?urls=${urls}&fileNames=${names}`, 'internal')
      ).toBe(true)

      expect(added).toEqual([
        { url: 'https://x.test/1.torrent', fileName: '1.torrent' },
        { url: 'https://x.test/2.torrent', fileName: '2.torrent' },
      ])
    })
  })
})

describe('DownloadManagerController deeplink confirmation', () => {
  const PATH = 'add?url=https%3A%2F%2Fexample.com%2Ffile.iso&fileName=f.iso'
  let added: Array<{ url: string; fileName?: string }>

  function setup(mode: unknown): void {
    added = []
    mockInvoke((channel, payload) => {
      if (channel === 'getConfirmMode') {
        if (mode instanceof Error) throw mode
        return mode
      }
      if (channel === 'add') {
        added.push(payload as { url: string; fileName?: string })
        return makeItem()
      }
      return channel === 'list' ? [] : null
    })
  }

  beforeEach(() => {
    ;(window.core!.ipc!.invoke as ReturnType<typeof vi.fn>).mockReset()
  })

  it('holds an external deeplink until the user confirms (default mode)', async () => {
    setup('external')
    const controller = new DownloadManagerController(() => {})
    expect(await controller.applyDeeplinkPath(PATH, 'external')).toBe(true)
    expect(added).toEqual([])
    expect(controller.state.pending).toEqual([
      { url: 'https://example.com/file.iso', fileName: 'f.iso' },
    ])

    await controller.confirmPending()
    expect(added).toEqual([{ url: 'https://example.com/file.iso', fileName: 'f.iso' }])
    expect(controller.state.pending).toEqual([])
  })

  it('drops a held deeplink on discard without downloading', async () => {
    setup('external')
    const controller = new DownloadManagerController(() => {})
    await controller.applyDeeplinkPath(PATH, 'external')
    controller.discardPending()
    expect(controller.state.pending).toEqual([])
    expect(added).toEqual([])
  })

  it('downloads an internal deeplink right away in external mode', async () => {
    setup('external')
    const controller = new DownloadManagerController(() => {})
    await controller.applyDeeplinkPath(PATH, 'internal')
    expect(added).toHaveLength(1)
    expect(controller.state.pending).toEqual([])
  })

  it('holds an internal deeplink in always mode', async () => {
    setup('always')
    const controller = new DownloadManagerController(() => {})
    await controller.applyDeeplinkPath(PATH, 'internal')
    expect(added).toEqual([])
    expect(controller.state.pending).toHaveLength(1)
  })

  it('downloads an external deeplink right away in never mode', async () => {
    setup('never')
    const controller = new DownloadManagerController(() => {})
    await controller.applyDeeplinkPath(PATH, 'external')
    expect(added).toHaveLength(1)
  })

  it('asks when the mode cannot be read', async () => {
    setup(new Error('backend down'))
    const controller = new DownloadManagerController(() => {})
    await controller.applyDeeplinkPath(PATH, 'internal')
    expect(added).toEqual([])
    expect(controller.state.pending).toHaveLength(1)
  })

  it('treats a deeplink without a source as external', async () => {
    setup('external')
    const controller = new DownloadManagerController(() => {})
    await controller.applyDeeplinkPath(PATH)
    expect(added).toEqual([])
    expect(controller.state.pending).toHaveLength(1)
  })

  it('puts confirm on Enter and discard on Delete while something is held', async () => {
    let getter: (() => ReturnType<DownloadManagerController['getKeyActions']>) | null = null
    vi.mocked(window.core!.shell!.registerShellActions).mockImplementation((fn) => {
      getter = fn as typeof getter
    })
    setup('external')
    const controller = new DownloadManagerController(() => {})
    controller.connect()
    controller.store.setState({ items: [makeItem()], selectedIndex: 0 })
    await controller.applyDeeplinkPath(PATH, 'external')
    controller.store.setState({ items: [makeItem()], selectedIndex: 0 })

    const actions = flattenShellActions(getter!())
    const firstEnter = actions.find(
      (a) => a.key === 'Enter' && !a.modifiers?.length && a.activeOn?.() !== false
    )
    const firstDelete = actions.find((a) => a.key === 'Delete' && a.activeOn?.() !== false)
    expect(firstEnter?.id).toBe('dm-confirm-pending')
    expect(firstDelete?.id).toBe('dm-discard-pending')

    firstDelete?.handler?.()
    expect(controller.state.pending).toEqual([])
    const afterEnter = flattenShellActions(getter!()).find(
      (a) => a.key === 'Enter' && !a.modifiers?.length && a.activeOn?.() !== false
    )
    expect(afterEnter?.id).toBe('dm-enter')
    controller.disconnect()
  })
})

describe('DownloadManagerController keyboard actions', () => {
  let controlOmniBarMock: ReturnType<typeof vi.fn>
  let getter: (() => ReturnType<DownloadManagerController['getKeyActions']>) | null = null

  beforeEach(() => {
    controlOmniBarMock = window.core!.shell!.controlOmniBar as ReturnType<typeof vi.fn>
    controlOmniBarMock.mockReset()
    vi.mocked(window.core!.shell!.registerShellActions).mockImplementation((fn) => {
      getter = fn as typeof getter
    })
    mockInvoke((channel) => (channel === 'list' ? [makeItem()] : null))
  })

  it('hides the omnibar when navigating down into the list', () => {
    const controller = new DownloadManagerController(() => {})
    controller.connect()
    controller.store.setState({ items: [makeItem()], selectedIndex: -1 })

    const down = flattenShellActions(getter!()).find((a) => a.key === 'ArrowDown')
    down?.handler?.()

    expect(controlOmniBarMock).toHaveBeenCalledWith('hide')
    expect(controller.state.selectedIndex).toBe(0)
    controller.disconnect()
  })

  it('shows the omnibar when navigating up past the first item', () => {
    const controller = new DownloadManagerController(() => {})
    controller.connect()
    controller.store.setState({ items: [makeItem()], selectedIndex: 0 })

    const up = flattenShellActions(getter!()).find((a) => a.key === 'ArrowUp')
    up?.handler?.()

    expect(controlOmniBarMock).toHaveBeenCalledWith('show')
    expect(controller.state.selectedIndex).toBe(-1)
    controller.disconnect()
  })

  it('exposes Enter, Shift+Enter, and hold Delete when an item is selected', async () => {
    const controller = new DownloadManagerController(() => {})
    controller.connect()
    await Promise.resolve()
    await Promise.resolve()
    controller.store.setState({ items: [makeItem({ status: 'completed' })], selectedIndex: 0 })

    const actions = getter!()
    const enter = actions.find((a) => a.id === 'dm-enter')
    const shiftEnter = actions.find((a) => a.key === 'Enter' && a.modifiers?.includes('shift'))
    const del = actions.find((a) => a.id === 'dm-remove')

    expect(enter?.activeOn?.()).toBe(true)
    expect(shiftEnter?.activeOn?.()).toBe(true)
    expect(shiftEnter?.showInMenu).toBe(true)
    expect(shiftEnter?.hint).toBeUndefined()
    expect(del?.trigger).toBe('hold')
    expect(del?.label).toBe('Remove from List')
    // The shell words the hold ("Hold [Del]") and the early-release toast.
    expect(del?.holdCancelToast).toBeUndefined()
    controller.disconnect()
  })

  it('retries failed downloads on Enter and hides Shift+Enter', async () => {
    const resumed: string[] = []
    mockInvoke((channel, payload) => {
      if (channel === 'resume') resumed.push((payload as { id: string }).id)
      return channel === 'list' ? [makeItem({ status: 'failed' })] : null
    })

    const controller = new DownloadManagerController(() => {})
    controller.connect()
    controller.store.setState({ items: [makeItem({ status: 'failed' })], selectedIndex: 0 })

    const actions = getter!()
    const enter = actions.find((a) => a.id === 'dm-enter')
    const shiftEnter = actions.find((a) => a.key === 'Enter' && a.modifiers?.includes('shift'))

    expect(enter?.activeOn?.()).toBe(true)
    expect(shiftEnter?.activeOn?.()).toBe(false)
    expect(shiftEnter?.showInMenu).toBe(false)
    enter?.handler?.()
    await Promise.resolve()
    expect(resumed).toEqual(['d1'])
    controller.disconnect()
  })

  it('registers shell actions for multi-select and bulk remove', () => {
    const controller = new DownloadManagerController(() => {})
    controller.connect()
    controller.store.setState({
      items: [makeItem({ id: 'd1' }), makeItem({ id: 'd2', fileName: 'two.iso' })],
      selectedIndex: 0,
    })

    const menuActions = () => getter!().filter((a) => a.showInMenu)
    expect(menuActions().some((a) => a.id === 'dm-select-all')).toBe(true)

    controller.setMultiSelectMode(true)
    controller.toggleCheck('d1')
    expect(menuActions().some((a) => a.id === 'dm-remove-selected')).toBe(true)
    // Exit Select Mode already has a footer chip (Esc) — it must not also
    // clutter the menu, which is reserved for actions that don't fit there.
    expect(menuActions().some((a) => a.id === 'dm-exit-select')).toBe(false)

    controller.disconnect()
  })

  it('exposes Space to enter multi-select and toggle checks, Ctrl+A to select all', () => {
    const controller = new DownloadManagerController(() => {})
    controller.connect()
    controller.store.setState({
      items: [makeItem({ id: 'd1' }), makeItem({ id: 'd2', fileName: 'two.iso' })],
      selectedIndex: 0,
    })

    const selectAll = getter!().find((a) => a.id === 'dm-select-all')
    expect(selectAll).toMatchObject({ key: 'a', modifiers: ['ctrl'], showInMenu: true })
    selectAll?.handler?.()
    expect(controller.state.multiSelectMode).toBe(true)
    expect(controller.state.checkedIds).toEqual(new Set(['d1', 'd2']))

    controller.setMultiSelectMode(false)
    controller.store.setState({ checkedIds: new Set(), selectedIndex: 0 })

    const space = getter!().find((a) => a.id === 'dm-space')
    expect(space).toMatchObject({ key: ' ', hint: 'Space' })
    space?.handler?.()
    expect(controller.state.multiSelectMode).toBe(true)
    expect(controller.state.checkedIds).toEqual(new Set(['d1']))

    space?.handler?.()
    expect(controller.state.checkedIds).toEqual(new Set())

    controller.disconnect()
  })

  it('exits multi-select mode on Escape only while it is active', () => {
    const controller = new DownloadManagerController(() => {})
    controller.connect()
    controller.store.setState({ items: [makeItem()], selectedIndex: 0 })

    const escInactive = getter!().find((a) => a.key === 'Escape')
    expect(escInactive?.activeOn?.()).toBe(false)

    controller.setMultiSelectMode(true)
    const escActive = getter!().find((a) => a.key === 'Escape')
    expect(escActive?.activeOn?.()).toBe(true)
    escActive?.handler?.()
    expect(controller.state.multiSelectMode).toBe(false)

    controller.disconnect()
  })

  it('removes all checked downloads after cancelling active ones', async () => {
    const removed: string[] = []
    const cancelled: string[] = []
    let items = [
      makeItem({ id: 'd1', status: 'downloading' }),
      makeItem({ id: 'd2', fileName: 'two.iso', status: 'completed' }),
    ]
    mockInvoke((channel, payload) => {
      if (channel === 'list') return items
      if (channel === 'cancel') {
        cancelled.push((payload as { id: string }).id)
        return null
      }
      if (channel === 'remove') {
        removed.push((payload as { id: string }).id)
        items = items.filter((item) => item.id !== (payload as { id: string }).id)
        return null
      }
      return null
    })

    const controller = new DownloadManagerController(() => {})
    controller.connect()
    controller.store.setState({
      items,
      selectedIndex: 0,
      multiSelectMode: true,
      checkedIds: new Set(['d1', 'd2']),
    })

    await controller.handleRemoveSelected()

    expect(cancelled).toEqual(['d1'])
    expect(removed).toEqual(['d1', 'd2'])
    expect(controller.state.multiSelectMode).toBe(false)
    expect(controller.state.checkedIds.size).toBe(0)
    controller.disconnect()
  })

  it('shows the omnibar after removing the only download', async () => {
    mockInvoke((channel, _payload) => {
      if (channel === 'list') return []
      if (channel === 'remove') return null
      return null
    })

    const controller = new DownloadManagerController(() => {})
    controller.connect()
    controller.store.setState({ items: [makeItem()], selectedIndex: 0 })

    await controller.handleRemove()

    expect(controller.state.selectedIndex).toBe(-1)
    expect(controlOmniBarMock).toHaveBeenCalledWith('show')
    controller.disconnect()
  })

  it('refreshes shell actions after the list loads', async () => {
    mockInvoke((channel) => (channel === 'list' ? [makeItem()] : null))

    const controller = new DownloadManagerController(() => {})
    controller.connect()
    await Promise.resolve()

    expect(window.core!.shell!.refreshShellActions).toHaveBeenCalled()
    controller.disconnect()
  })

  it('exits multi-select mode when the list becomes empty', async () => {
    let list: DownloadItem[] = [makeItem()]
    mockInvoke((channel) => (channel === 'list' ? list : null))

    const controller = new DownloadManagerController(() => {})
    controller.connect()
    await Promise.resolve()
    controller.store.setState({ multiSelectMode: true, checkedIds: new Set(['d1']) })

    list = []
    await controller.refresh()

    expect(controller.state.multiSelectMode).toBe(false)
    expect(controller.state.checkedIds.size).toBe(0)
    controller.disconnect()
  })

  it('selects the first item when entering multi-select with no selection', () => {
    const controller = new DownloadManagerController(() => {})
    controller.connect()
    controller.store.setState({
      items: [makeItem({ id: 'd1' }), makeItem({ id: 'd2', fileName: 'two.iso' })],
      selectedIndex: -1,
    })

    controller.setMultiSelectMode(true)

    expect(controller.state.selectedIndex).toBe(0)
    expect(controller.state.multiSelectMode).toBe(true)
    controller.disconnect()
  })

  it('selects all filtered downloads on Ctrl+A', () => {
    const controller = new DownloadManagerController(() => {})
    controller.connect()
    controller.store.setState({
      items: [makeItem({ id: 'd1' }), makeItem({ id: 'd2', fileName: 'two.iso' })],
      selectedIndex: 0,
    })

    const selectAll = getter!().find((a) => a.id === 'dm-select-all')
    expect(selectAll?.activeOn?.()).toBe(true)
    selectAll?.handler?.()

    expect(controller.state.multiSelectMode).toBe(true)
    expect(controller.state.checkedIds).toEqual(new Set(['d1', 'd2']))
    controller.disconnect()
  })

  it('exits multi-select mode after removing the last download individually', async () => {
    mockInvoke((channel, _payload) => {
      if (channel === 'list') return []
      if (channel === 'remove') return null
      return null
    })

    const controller = new DownloadManagerController(() => {})
    controller.connect()
    controller.store.setState({
      items: [makeItem()],
      selectedIndex: 0,
      multiSelectMode: true,
      checkedIds: new Set(['d1']),
    })

    await controller.handleRemove()

    expect(controller.state.multiSelectMode).toBe(false)
    expect(controller.state.checkedIds.size).toBe(0)
    controller.disconnect()
  })
})

describe('DownloadManagerController linked downloads', () => {
  const group = (id: string, role: 'output' | 'part', at: string) =>
    makeItem({ id, fileName: id, group: { id: 'g', role }, createdAt: at, updatedAt: at })
  const linked = () => [
    group('out', 'output', '2024-01-01T00:00:00.000Z'),
    group('p1', 'part', '2024-01-01T00:00:01.000Z'),
    group('p2', 'part', '2024-01-01T00:00:02.000Z'),
    makeItem({ id: 'solo', status: 'completed', createdAt: '2023-01-01T00:00:00.000Z' }),
  ]

  it('lists parts right after their output', () => {
    mockInvoke((channel) => (channel === 'list' ? [] : null))
    const controller = new DownloadManagerController(() => {})
    controller.store.setState({ items: linked() })
    expect(controller.filteredItems.map((i) => i.id)).toEqual(['out', 'p1', 'p2', 'solo'])
  })

  it('Delete on any item of a group warns about the whole group and removes it at once', async () => {
    const calls: Array<[string, unknown]> = []
    mockInvoke((channel, payload) => {
      calls.push([channel, payload])
      return channel === 'list' ? [] : null
    })
    const controller = new DownloadManagerController(() => {})
    controller.store.setState({ items: linked(), selectedIndex: 2 })
    await vi.waitFor(() => expect(controller.t.t('actions.cancel')).not.toBe(''))
    const del = flattenShellActions(controller.getKeyActions()).find((a) => a.id === 'dm-remove')!
    expect(del.label).toBe('Remove 3 Linked Downloads from List')
    expect(del.holdCancelToast).toBeUndefined()
    await controller.handleRemove()
    expect(calls.filter(([c]) => c !== 'list')).toEqual([['removeGroup', { id: 'p2' }]])
  })

  it('bulk remove removes each checked group once', async () => {
    const calls: Array<[string, unknown]> = []
    mockInvoke((channel, payload) => {
      calls.push([channel, payload])
      return channel === 'list' ? [] : null
    })
    const controller = new DownloadManagerController(() => {})
    controller.store.setState({
      items: linked(),
      selectedIndex: 0,
      multiSelectMode: true,
      checkedIds: new Set(['p1', 'out', 'solo']),
    })
    await controller.handleRemoveSelected()
    expect(calls.filter(([c]) => c !== 'list')).toEqual([
      ['removeGroup', { id: 'out' }],
      ['remove', { id: 'solo' }],
    ])
  })
})

describe('DownloadManagerController preview clips', () => {
  const video = (id: string, status: DownloadItem['status'] = 'completed'): DownloadItem =>
    makeItem({ id, status, fileName: `${id}.mp4`, filePath: `/d/${id}.mp4` })

  let clipCalls: string[]

  beforeEach(() => {
    vi.useFakeTimers()
    ;(window.core!.ipc!.invoke as ReturnType<typeof vi.fn>).mockReset()
    clipCalls = []
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  function setup(items: DownloadItem[]): DownloadManagerController {
    mockInvoke((channel, payload) => {
      if (channel === 'list') return items
      if (channel === 'previewClip') {
        const { id } = payload as { id: string }
        clipCalls.push(id)
        return `nuxy-ext://cache/x/${id}.mp4`
      }
      return null
    })
    const controller = new DownloadManagerController(() => {})
    controller.connect()
    return controller
  }

  it('loads the clip of the selected finished video once the selection settles', async () => {
    const controller = setup([video('a'), video('b')])
    await vi.advanceTimersByTimeAsync(0)
    expect(clipCalls).toEqual([])
    await vi.advanceTimersByTimeAsync(500)
    expect(clipCalls).toEqual(['a'])
    expect(controller.clipUrl(controller.filteredItems[0])).toBe('nuxy-ext://cache/x/a.mp4')
    controller.disconnect()
  })

  it('skips the items passed over while moving through the list', async () => {
    const controller = setup([video('a'), video('b'), video('c')])
    await vi.advanceTimersByTimeAsync(0)
    controller.setSelectedIndex(1)
    await vi.advanceTimersByTimeAsync(100)
    controller.setSelectedIndex(2)
    await vi.advanceTimersByTimeAsync(500)
    expect(clipCalls).toEqual(['c'])
    controller.disconnect()
  })

  it('asks for a clip only once per download', async () => {
    const controller = setup([video('a')])
    await vi.advanceTimersByTimeAsync(3000)
    expect(clipCalls).toEqual(['a'])
    controller.disconnect()
  })

  it('does not ask for running downloads or other files', async () => {
    const controller = setup([
      video('a', 'downloading'),
      makeItem({ id: 'iso', status: 'completed' }),
    ])
    await vi.advanceTimersByTimeAsync(1000)
    controller.setSelectedIndex(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(clipCalls).toEqual([])
    controller.disconnect()
  })

  it('asks for a video whose name has no extension but whose path does', async () => {
    setup([
      makeItem({ id: 'yt', status: 'completed', fileName: 'Title', filePath: '/d/Title.webm' }),
    ])
    await vi.advanceTimersByTimeAsync(500)
    expect(clipCalls).toEqual(['yt'])
  })

  it('asks once a selected download finishes', async () => {
    const items = [video('a', 'downloading')]
    const controller = setup(items)
    await vi.advanceTimersByTimeAsync(1000)
    items[0] = video('a')
    await vi.advanceTimersByTimeAsync(1500)
    expect(clipCalls).toEqual(['a'])
    controller.disconnect()
  })

  it('has no clip url before the clip loaded', () => {
    const controller = new DownloadManagerController(() => {})
    expect(controller.clipUrl(video('a'))).toBeNull()
  })
})

describe('DownloadManagerController new-download form', () => {
  const URL_ = 'https://example.com/file.iso'
  const defaults = {
    engine: 'aria2',
    connections: 8,
    dir: '~/Downloads',
    aria2: true,
    folders: ['~/Downloads', '~/Videos'],
  }
  let getter: (() => ReturnType<DownloadManagerController['getKeyActions']>) | null = null
  let controlOmniBarMock: ReturnType<typeof vi.fn>
  let added: unknown[]

  beforeEach(() => {
    vi.useFakeTimers()
    added = []
    controlOmniBarMock = window.core!.shell!.controlOmniBar as ReturnType<typeof vi.fn>
    controlOmniBarMock.mockReset()
    vi.mocked(window.core!.shell!.registerShellActions).mockImplementation((fn) => {
      getter = fn as typeof getter
    })
    mockInvoke((channel, payload) => {
      if (channel === 'list') return [makeItem({ status: 'completed' })]
      if (channel === 'addDefaults') return defaults
      if (channel === 'add') {
        added.push(payload)
        return makeItem()
      }
      return null
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  async function connected(query = URL_): Promise<DownloadManagerController> {
    const controller = new DownloadManagerController(() => {})
    controller.connect()
    await vi.advanceTimersByTimeAsync(0)
    controller.setQuery(query)
    return controller
  }

  function action(key: string, pick: (a: { id?: string }) => boolean = () => true) {
    return flattenShellActions(getter!()).find(
      (a) => a.key === key && a.activeOn?.() !== false && pick(a)
    )
  }

  it('shows the form, not the list, while the query is a link', async () => {
    const controller = await connected()
    expect(controller.draft).toEqual({
      url: URL_,
      engine: 'aria2',
      connections: 8,
      dir: '~/Downloads',
      fileName: null,
    })
    expect(controller.filteredItems).toEqual([])
    controller.setQuery('file')
    expect(controller.draft).toBeNull()
    expect(controller.filteredItems).toHaveLength(1)
    controller.disconnect()
  })

  it('starts the download with the chosen options on Enter and clears the search bar', async () => {
    const controller = await connected(`${URL_} @via:aria2 @parts:16 @dir:~/Videos @name:a.iso`)
    action('Enter')?.handler?.()
    await vi.advanceTimersByTimeAsync(0)
    expect(added).toEqual([
      { url: URL_, fileName: 'a.iso', dir: '~/Videos', engine: 'aria2', connections: 16 },
    ])
    expect(controlOmniBarMock).toHaveBeenCalledWith({ type: 'set', value: '' })
    controller.disconnect()
  })

  it('moves between the rows with ↑↓, leaving the search bar', async () => {
    const controller = await connected()
    action('ArrowDown')?.handler?.()
    expect(controller.state.formRow).toBe(0)
    expect(controlOmniBarMock).toHaveBeenCalledWith('hide')
    action('ArrowDown')?.handler?.()
    expect(controller.activeFormRow).toBe('parts')
    action('ArrowUp')?.handler?.()
    action('ArrowUp')?.handler?.()
    expect(controller.state.formRow).toBe(-1)
    expect(controlOmniBarMock).toHaveBeenCalledWith('show')
    controller.disconnect()
  })

  it('changes the active row with ←→ by rewriting the search bar', async () => {
    const controller = await connected()
    action('ArrowDown')?.handler?.()
    action('ArrowRight')?.handler?.()
    expect(controlOmniBarMock).toHaveBeenCalledWith({ type: 'set', value: `@via:curl ${URL_}` })
    controller.disconnect()
  })

  it('leaves ←→ to the search bar while it has focus', async () => {
    const controller = await connected()
    expect(action('ArrowRight')).toBeUndefined()
    controller.disconnect()
  })

  it('does not offer the list actions while the form is open', async () => {
    const controller = await connected()
    expect(action('Delete', (a) => a.id === 'dm-remove')).toBeUndefined()
    expect(action('Enter', (a) => a.id === 'dm-enter')).toBeUndefined()
    controller.disconnect()
  })

  describe('editing the folder and the file name', () => {
    async function onRow(controller: DownloadManagerController, row: string): Promise<void> {
      while (controller.activeFormRow !== row) action('ArrowDown')?.handler?.()
    }

    it('edits the name row on Enter instead of starting the download', async () => {
      const controller = await connected()
      await onRow(controller, 'name')
      expect(action('Enter')?.id).toBe('dm-add-edit')
      action('Enter')?.handler?.()
      await vi.advanceTimersByTimeAsync(0)
      expect(controller.state.editingRow).toBe('name')
      expect(added).toEqual([])
      controller.disconnect()
    })

    it('edits the folder row on Enter too', async () => {
      const controller = await connected()
      await onRow(controller, 'dir')
      action('Enter')?.handler?.()
      expect(controller.state.editingRow).toBe('dir')
      controller.disconnect()
    })

    it('still starts the download with Enter on the method row', async () => {
      const controller = await connected()
      await onRow(controller, 'via')
      action('Enter')?.handler?.()
      await vi.advanceTimersByTimeAsync(0)
      expect(added).toHaveLength(1)
      controller.disconnect()
    })

    it('starts the download with Ctrl+Enter from any row', async () => {
      const controller = await connected()
      await onRow(controller, 'name')
      flattenShellActions(getter!())
        .find((a) => a.key === 'Enter' && a.modifiers?.includes('ctrl'))
        ?.handler?.()
      await vi.advanceTimersByTimeAsync(0)
      expect(added).toHaveLength(1)
      controller.disconnect()
    })

    it('writes a committed value into the search bar and stops editing', async () => {
      const controller = await connected()
      await onRow(controller, 'name')
      action('Enter')?.handler?.()
      controller.commitField('name', ' my file.iso ')
      expect(controlOmniBarMock).toHaveBeenCalledWith({
        type: 'set',
        value: `@name:"my file.iso" ${URL_}`,
      })
      expect(controller.draft?.fileName).toBe('my file.iso')
      expect(controller.state.editingRow).toBeNull()
      controller.commitField('dir', '/mnt/data')
      expect(controller.draft?.dir).toBe('/mnt/data')
      controller.disconnect()
    })

    it('goes back to the default when the value is cleared', async () => {
      const controller = await connected(`${URL_} @name:x.iso`)
      controller.commitField('name', '  ')
      expect(controller.draft?.fileName).toBeNull()
      expect(controller.state.query).toBe(URL_)
      controller.disconnect()
    })

    it('drops the edit on cancel', async () => {
      const controller = await connected()
      await onRow(controller, 'name')
      action('Enter')?.handler?.()
      controller.cancelEdit()
      expect(controller.state.editingRow).toBeNull()
      expect(controller.draft?.fileName).toBeNull()
      controller.disconnect()
    })
  })

  it('steps a row from its stepper chevrons and selects a row by click', async () => {
    const controller = await connected()
    controller.stepRow('parts', 1)
    expect(controlOmniBarMock).toHaveBeenCalledWith({ type: 'set', value: `@parts:16 ${URL_}` })
    controller.selectFormRow(2)
    expect(controller.activeFormRow).toBe('dir')
    expect(controlOmniBarMock).toHaveBeenCalledWith('hide')
    controller.disconnect()
  })

  it('remembers which way a row was stepped, for the slide', async () => {
    const controller = await connected()
    controller.stepRow('via', -1)
    expect(controller.state.lastStep).toEqual({ row: 'via', direction: -1 })
    action('ArrowDown')?.handler?.()
    action('ArrowRight')?.handler?.()
    expect(controller.state.lastStep).toEqual({ row: 'via', direction: 1 })
    controller.disconnect()
  })
})

describe('DownloadManagerController link probe', () => {
  const URL_ = 'https://example.com/v.mp4'
  const info = {
    url: URL_,
    finalUrl: URL_,
    status: 206,
    size: 5000,
    contentType: 'video/mp4',
    fileName: 'Real Name.mp4',
    fileNameFromServer: true,
    lastModified: null,
    resumable: true,
    server: null,
    hosts: ['example.com'],
    kind: 'video',
  }
  const defaults = {
    engine: 'aria2',
    connections: 8,
    dir: '~/Downloads',
    aria2: true,
    folders: ['~/Downloads'],
  }
  let calls: Array<[string, unknown]>
  let probeAnswer: () => unknown
  let getter: (() => ReturnType<DownloadManagerController['getKeyActions']>) | null = null

  beforeEach(() => {
    vi.useFakeTimers()
    calls = []
    probeAnswer = () => info
    vi.mocked(window.core!.shell!.registerShellActions).mockImplementation((fn) => {
      getter = fn as typeof getter
    })
    mockInvoke((channel, payload) => {
      if (channel !== 'list' && channel !== 'previewClip') calls.push([channel, payload])
      if (channel === 'list') return []
      if (channel === 'addDefaults') return defaults
      if (channel === 'probeLink') return probeAnswer()
      if (channel === 'probeMedia') return { media: { durationSec: 5 }, thumbnail: 'nuxy-ext://t' }
      if (channel === 'freeSpace') return 1_000_000
      if (channel === 'add') return makeItem()
      return null
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  async function opened(query = URL_): Promise<DownloadManagerController> {
    const controller = new DownloadManagerController(() => {})
    controller.connect()
    await vi.advanceTimersByTimeAsync(0)
    controller.setQuery(query)
    return controller
  }

  const probes = () => calls.filter(([c]) => c === 'probeLink')

  it('probes the link once the query settles, then its media and the free space', async () => {
    const controller = await opened('https://example.com/v.m')
    controller.setQuery(URL_)
    expect(controller.state.linkProbe).toMatchObject({ status: 'loading' })
    await vi.advanceTimersByTimeAsync(1000)
    expect(probes()).toEqual([['probeLink', { url: URL_ }]])
    expect(controller.state.linkProbe).toMatchObject({ status: 'ready', info })
    expect(controller.state.linkMedia).toMatchObject({
      url: URL_,
      preview: { thumbnail: 'nuxy-ext://t' },
    })
    expect(calls).toContainEqual(['freeSpace', { dir: '~/Downloads' }])
    expect(controller.state.freeSpace).toEqual({ dir: '~/Downloads', bytes: 1_000_000 })
    controller.disconnect()
  })

  it('does not probe again when only the options change', async () => {
    const controller = await opened()
    await vi.advanceTimersByTimeAsync(1000)
    controller.setQuery(`${URL_} @parts:16`)
    await vi.advanceTimersByTimeAsync(1000)
    expect(probes()).toHaveLength(1)
    controller.disconnect()
  })

  it('drops an answer for a link no longer in the search bar', async () => {
    let release: (v: unknown) => void = () => {}
    probeAnswer = () => new Promise((r) => (release = r))
    const controller = await opened()
    await vi.advanceTimersByTimeAsync(500)
    controller.setQuery('other')
    release(info)
    await vi.advanceTimersByTimeAsync(0)
    expect(controller.state.linkProbe).toBeNull()
    controller.disconnect()
  })

  it('keeps a probe failure as the reason', async () => {
    probeAnswer = () => {
      throw new Error('Could not reach the server: timeout')
    }
    const controller = await opened()
    await vi.advanceTimersByTimeAsync(1000)
    expect(controller.state.linkProbe).toMatchObject({
      status: 'failed',
      error: 'Could not reach the server: timeout',
    })
    controller.disconnect()
  })

  it("switches to one connection when the server can't send parts, unless chosen", async () => {
    probeAnswer = () => ({ ...info, resumable: false })
    const controller = await opened()
    await vi.advanceTimersByTimeAsync(1000)
    expect(controller.draft?.engine).toBe('curl')
    controller.setQuery(`${URL_} @via:aria2`)
    expect(controller.draft?.engine).toBe('aria2')
    controller.disconnect()
  })

  it("starts with the server's file name and size", async () => {
    const controller = await opened()
    await vi.advanceTimersByTimeAsync(1000)
    expect(controller.suggestedFileName).toBe('Real Name.mp4')
    flattenShellActions(getter!())
      .find((a) => a.key === 'Enter' && a.activeOn?.() !== false)
      ?.handler?.()
    await vi.advanceTimersByTimeAsync(0)
    expect(calls.find(([c]) => c === 'add')?.[1]).toMatchObject({
      fileName: 'Real Name.mp4',
      totalBytes: 5000,
    })
    controller.disconnect()
  })

  it('lets a typed name win over the server one', async () => {
    const controller = await opened(`${URL_} @name:mine.mp4`)
    await vi.advanceTimersByTimeAsync(1000)
    controller.setQuery(`${URL_} @name:mine.mp4`)
    await controller.startDraft()
    expect(calls.find(([c]) => c === 'add')?.[1]).toMatchObject({ fileName: 'mine.mp4' })
    controller.disconnect()
  })
})
