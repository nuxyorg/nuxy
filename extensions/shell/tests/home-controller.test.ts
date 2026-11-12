/* cspell:ignore prefs unhides */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ShellController } from '../controller.ts'

vi.hoisted(() => {
  ;(globalThis as any).window = {
    innerWidth: 1920,
    innerHeight: 1080,
    core: {
      ipc: { invoke: vi.fn() },
      shell: {
        registerShellActions: vi.fn(),
        refreshShellActions: vi.fn(),
        resetToolState: vi.fn(),
        setSearchPlaceholder: vi.fn(),
      },
      events: { on: vi.fn(() => () => {}) },
      deeplink: { dispatch: vi.fn() },
    },
  }
  ;(globalThis as any).document = {
    documentElement: { style: { zoom: '' } },
    createTreeWalker: vi.fn(() => ({ nextNode: vi.fn() })),
  }
})

const tool = (id: string, name: string, category?: string, settings = false) => ({
  id,
  manifest: {
    id,
    name,
    version: '1.0.0',
    type: 'tool',
    ...(category ? { category } : {}),
    ...(settings ? { entry: { settings: 'settings.json' } } : {}),
  },
})

const TOOLS = [
  tool('power', 'Power', 'system', true),
  tool('packages', 'Packages', 'system'),
  tool('notes', 'Notes', 'productivity'),
]

const key = (k: string) => ({ key: k, preventDefault: vi.fn() }) as unknown as KeyboardEvent

async function flush() {
  for (let i = 0; i < 10; i++) await Promise.resolve()
}

function makeCtrl() {
  const ctrl = new ShellController(() => {})
  ctrl.tools.setTools(TOOLS as never[])
  ctrl.setSavedQuery('')
  return ctrl
}

const navIds = (ctrl: ShellController) => ctrl.providers.navigableResults.map((r) => r.id)

beforeEach(() => {
  vi.mocked(window.core!.ipc.invoke).mockReset()
  vi.mocked(window.core!.ipc.invoke).mockResolvedValue({ success: true, data: null })
})

describe('home tool list in the controller', () => {
  it('shows a flat alphabetical tool list on the empty home page', () => {
    const ctrl = makeCtrl()
    expect(navIds(ctrl)).toEqual(['notes', 'packages', 'power'])
    expect(ctrl.state.omnibarSections.map((s) => s.id)).toEqual(['all'])
  })

  it('ArrowRight/ArrowLeft do not expand or collapse anything', () => {
    const ctrl = makeCtrl()
    ctrl.setSelectedIndex(0)
    ctrl.handleOmniKeyDown(key('ArrowRight'))
    ctrl.handleOmniKeyDown(key('ArrowLeft'))
    expect(navIds(ctrl)).toEqual(['notes', 'packages', 'power'])
  })

  it('Enter on a home row opens the tool', () => {
    const ctrl = makeCtrl()
    ctrl.setSelectedIndex(1)
    const clickSpy = vi.spyOn(ctrl, 'handleItemClick').mockResolvedValue(undefined)
    ctrl.handleOmniKeyDown(key('Enter'))
    expect(clickSpy).toHaveBeenCalledWith(expect.objectContaining({ id: 'packages', isTool: true }))
  })

  it('typing shows the flat tool list', () => {
    const ctrl = makeCtrl()
    ctrl.setSavedQuery('p')
    expect(ctrl.state.omnibarSections[0].id).toBe('tools')
  })
})

describe('Ctrl+K palette freshness', () => {
  it('re-reads the tool actions when the palette opens (no stale snapshot)', () => {
    const ctrl = makeCtrl()
    vi.spyOn(ctrl, 'ensureShellFocus').mockImplementation(() => {})
    const refresh = vi.mocked(window.core!.shell!.refreshShellActions)
    refresh.mockClear()
    ctrl.toggleCommandPalette()
    expect(refresh).toHaveBeenCalledTimes(1)
    ctrl.toggleCommandPalette() // closing does not need a refresh
    expect(refresh).toHaveBeenCalledTimes(1)
  })
})

describe('home Ctrl+K actions', () => {
  it('has no actions when nothing is selected', () => {
    const ctrl = makeCtrl()
    expect(ctrl.commandPaletteActions()).toEqual([])
  })

  it('pins the selected tool, persists it and keeps the selection on it', () => {
    const ctrl = makeCtrl()
    ctrl.setSelectedIndex(2) // power
    const actions = ctrl.commandPaletteActions()
    expect(actions.map((a) => a.id)).toEqual(['home:pin', 'home:settings', 'home:hide'])
    actions.find((a) => a.id === 'home:pin')!.handler!()

    expect(ctrl.homePrefs.pinned).toEqual(['power'])
    expect(window.core!.ipc.invoke).toHaveBeenCalledWith('com.nuxy.shell', 'setHomePrefs', {
      pinned: ['power'],
      hidden: [],
    })
    expect(ctrl.state.omnibarSections[0].id).toBe('pinned')
    const sel = ctrl.providers.navigableResults[ctrl.store.getState().selectedIndex]
    expect(sel).toMatchObject({ id: 'power', homeSection: 'pinned' })
  })

  it('moves pinned tools and hides tools from home', () => {
    const ctrl = makeCtrl()
    ctrl.applyHomePrefs({ pinned: ['power', 'notes'], hidden: [] })
    ctrl.setSelectedIndex(1) // notes in pinned
    ctrl.commandPaletteActions().find((a) => a.id === 'home:move-up')!.handler!()
    expect(ctrl.homePrefs.pinned).toEqual(['notes', 'power'])
    expect(ctrl.store.getState().selectedIndex).toBe(0)

    ctrl.commandPaletteActions().find((a) => a.id === 'home:hide')!.handler!()
    expect(ctrl.homePrefs).toEqual({ pinned: ['power'], hidden: ['notes'] })
    expect(navIds(ctrl)).not.toContain('notes')
  })

  it('open settings dispatches the settings deeplink', () => {
    const ctrl = makeCtrl()
    ctrl.applyHomePrefs({ pinned: ['power'], hidden: [] })
    ctrl.setSelectedIndex(0)
    ctrl.commandPaletteActions().find((a) => a.id === 'home:settings')!.handler!()
    expect(window.core!.deeplink!.dispatch).toHaveBeenCalledWith('nuxy://settings/extension/power')
  })

  it('loads pinned/hidden and shell settings from the backend', async () => {
    vi.mocked(window.core!.ipc.invoke).mockImplementation(async (ext: string, ch: string) => {
      if (ext === 'com.nuxy.shell' && ch === 'getHomePrefs') {
        return {
          success: true,
          data: { pinned: ['notes'], hidden: ['power'], showHidden: false, homeGlance: false },
        }
      }
      return { success: true, data: null }
    })
    const ctrl = makeCtrl()
    ctrl.loadHomePrefs()
    await flush()
    expect(ctrl.homePrefs).toEqual({ pinned: ['notes'], hidden: ['power'] })
    expect(ctrl.state.omnibarSections[0].id).toBe('pinned')
  })
})

describe('home glance (status bar)', () => {
  const glanceProvider = {
    id: 'clock',
    manifest: { id: 'clock', name: 'Clock', providerGlance: true },
  }

  function mockGlance() {
    vi.mocked(window.core!.ipc.invoke).mockImplementation(async (ext: string, ch: string) => {
      if (ext === 'clock' && ch === 'eval') {
        return {
          success: true,
          data: {
            items: [
              { id: 'clock', title: '14:32', execute: { channel: 'open', payload: { a: 1 } } },
            ],
          },
        }
      }
      return { success: true, data: null }
    })
  }

  it('fetches glance on the empty home page for the status bar, not as a list row', async () => {
    mockGlance()
    const ctrl = makeCtrl()
    ctrl.providers.setProviders([glanceProvider] as never[])
    ctrl.setSavedQuery('')
    await flush()
    expect(window.core!.ipc.invoke).toHaveBeenCalledWith('clock', 'eval', {
      text: '',
      glance: true,
    })
    expect(ctrl.footerGlance).toEqual(['14:32'])
    expect(navIds(ctrl)).toEqual(['notes', 'packages', 'power'])
  })

  it('shows the glance only while nothing is selected', async () => {
    mockGlance()
    const ctrl = makeCtrl()
    ctrl.providers.setProviders([glanceProvider] as never[])
    ctrl.setSavedQuery('')
    await flush()
    ctrl.setSelectedIndex(0)
    expect(ctrl.footerGlance).toEqual([])
    ctrl.setSelectedIndex(-1)
    expect(ctrl.footerGlance).toEqual(['14:32'])
  })

  it('hides the glance while typing', async () => {
    mockGlance()
    const ctrl = makeCtrl()
    ctrl.providers.setProviders([glanceProvider] as never[])
    ctrl.setSavedQuery('')
    await flush()
    ctrl.setSavedQuery('no')
    expect(ctrl.footerGlance).toEqual([])
  })

  it('skips glance sources turned off in Settings', async () => {
    mockGlance()
    const ctrl = makeCtrl()
    ctrl.setHomeSettings({ glanceHidden: ['clock'] })
    ctrl.providers.setProviders([glanceProvider] as never[])
    ctrl.setSavedQuery('')
    await flush()
    expect(window.core!.ipc.invoke).not.toHaveBeenCalledWith('clock', 'eval', expect.anything())
    expect(ctrl.footerGlance).toEqual([])
  })

  it('re-collects the glance when a source is turned back on', async () => {
    mockGlance()
    const ctrl = makeCtrl()
    ctrl.setHomeSettings({ glanceHidden: ['clock'] })
    ctrl.providers.setProviders([glanceProvider] as never[])
    ctrl.setSavedQuery('')
    await flush()
    ctrl.setHomeSettings({ glanceHidden: [] })
    await flush()
    expect(ctrl.footerGlance).toEqual(['14:32'])
  })

  it('reads glanceHidden from the Settings update event', async () => {
    mockGlance()
    const ctrl = makeCtrl()
    ctrl.providers.setProviders([glanceProvider] as never[])
    ctrl.setSavedQuery('')
    await flush()
    expect(ctrl.footerGlance).toEqual(['14:32'])
    ;(ctrl as any)._bindHomeSettings() // what connect() does
    const on = vi.mocked(window.core!.events!.on)
    const listener = on.mock.calls.filter((c) => c[0] === 'extension-settings-updated').at(-1)?.[1]
    listener?.({ extId: 'com.nuxy.shell', values: { glanceHidden: ['clock'] } })
    await flush()
    expect(ctrl.footerGlance).toEqual([])
  })

  it('orders the glance by the saved source order; unordered sources keep theirs, after', async () => {
    vi.mocked(window.core!.ipc.invoke).mockImplementation(async (ext: string, ch: string) => {
      if (ch === 'eval') return { success: true, data: { items: [{ id: ext, title: ext }] } }
      return { success: true, data: null }
    })
    const src = (id: string) => ({ id, manifest: { id, name: id, providerGlance: true } })
    const ctrl = makeCtrl()
    ctrl.setHomeSettings({ glanceOrder: ['weather', 'clock'] })
    ctrl.providers.setProviders([src('clock'), src('updates'), src('weather')] as never[])
    ctrl.setSavedQuery('')
    await flush()
    expect(ctrl.footerGlance).toEqual(['weather', 'clock', 'updates'])

    ctrl.setHomeSettings({ glanceOrder: ['updates'] })
    await flush()
    expect(ctrl.footerGlance).toEqual(['updates', 'clock', 'weather'])
  })

  it('does not fetch glance when homeGlance is off', async () => {
    mockGlance()
    const ctrl = makeCtrl()
    ctrl.setHomeSettings({ homeGlance: false })
    ctrl.providers.setProviders([glanceProvider] as never[])
    ctrl.setSavedQuery('')
    await flush()
    expect(window.core!.ipc.invoke).not.toHaveBeenCalledWith('clock', 'eval', expect.anything())
    expect(ctrl.footerGlance).toEqual([])
  })
})
