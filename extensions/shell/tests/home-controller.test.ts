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

describe('home grouping in the controller', () => {
  it('shows collapsed category rows on the empty home page', () => {
    const ctrl = makeCtrl()
    expect(navIds(ctrl)).toEqual(['category:system', 'category:productivity'])
  })

  it('ArrowRight expands the selected category, Enter on the header collapses it', () => {
    const ctrl = makeCtrl()
    ctrl.setSelectedIndex(0)
    const right = key('ArrowRight')
    ctrl.handleOmniKeyDown(right)
    expect(right.preventDefault).toHaveBeenCalled()
    expect(navIds(ctrl)).toEqual(['category:system', 'packages', 'power', 'category:productivity'])
    expect(ctrl.store.getState().selectedIndex).toBe(0)

    ctrl.handleOmniKeyDown(key('Enter'))
    expect(navIds(ctrl)).toEqual(['category:system', 'category:productivity'])
  })

  it('Enter on a collapsed category expands it', () => {
    const ctrl = makeCtrl()
    ctrl.setSelectedIndex(1)
    ctrl.handleOmniKeyDown(key('Enter'))
    expect(navIds(ctrl)).toEqual(['category:system', 'category:productivity', 'notes'])
  })

  it('ArrowLeft on a child row collapses the category and selects its header', () => {
    const ctrl = makeCtrl()
    ctrl.toggleCategory('system')
    ctrl.setSelectedIndex(2)
    const left = key('ArrowLeft')
    ctrl.handleOmniKeyDown(left)
    expect(left.preventDefault).toHaveBeenCalled()
    expect(navIds(ctrl)).toEqual(['category:system', 'category:productivity'])
    expect(ctrl.store.getState().selectedIndex).toBe(0)
  })

  it('Enter on an expanded child row opens the tool', () => {
    const ctrl = makeCtrl()
    ctrl.toggleCategory('system')
    ctrl.setSelectedIndex(1)
    const clickSpy = vi.spyOn(ctrl, 'handleItemClick').mockResolvedValue(undefined)
    ctrl.handleOmniKeyDown(key('Enter'))
    expect(clickSpy).toHaveBeenCalledWith(expect.objectContaining({ id: 'packages', isTool: true }))
  })

  it('resetHomeState collapses every category', () => {
    const ctrl = makeCtrl()
    ctrl.toggleCategory('system')
    ctrl.resetHomeState()
    expect(navIds(ctrl)).toEqual(['category:system', 'category:productivity'])
  })

  it('typing shows the flat tool list', () => {
    const ctrl = makeCtrl()
    ctrl.setSavedQuery('p')
    expect(ctrl.state.omnibarSections[0].id).toBe('tools')
  })
})

describe('home Ctrl+K actions', () => {
  it('has no actions when nothing or a category row is selected', () => {
    const ctrl = makeCtrl()
    expect(ctrl.commandPaletteActions()).toEqual([])
    ctrl.setSelectedIndex(0)
    expect(ctrl.commandPaletteActions()).toEqual([])
  })

  it('pins the selected tool, persists it and keeps the selection on it', () => {
    const ctrl = makeCtrl()
    ctrl.toggleCategory('system')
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
    expect(navIds(ctrl)).not.toContain('category:productivity')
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

describe('home glance row', () => {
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

  it('fetches glance segments on the empty home page and shows one row first', async () => {
    mockGlance()
    const ctrl = makeCtrl()
    ctrl.providers.setProviders([glanceProvider] as never[])
    ctrl.setSavedQuery('')
    await flush()
    expect(window.core!.ipc.invoke).toHaveBeenCalledWith('clock', 'eval', {
      text: '',
      glance: true,
    })
    expect(ctrl.providers.navigableResults[0]).toMatchObject({ kind: 'glance', title: '14:32' })
  })

  it('Enter on the glance row runs the segment execute on its provider', async () => {
    mockGlance()
    const ctrl = makeCtrl()
    ctrl.providers.setProviders([glanceProvider] as never[])
    ctrl.setSavedQuery('')
    await flush()
    ctrl.setSelectedIndex(0)
    ctrl.handleOmniKeyDown(key('Enter'))
    await flush()
    expect(window.core!.ipc.invoke).toHaveBeenCalledWith(
      'clock',
      'open',
      { a: 1 },
      { callerExtId: 'com.nuxy.shell' }
    )
  })

  it('does not fetch glance when homeGlance is off', async () => {
    mockGlance()
    const ctrl = makeCtrl()
    ctrl.setHomeSettings({ homeGlance: false })
    ctrl.providers.setProviders([glanceProvider] as never[])
    ctrl.setSavedQuery('')
    await flush()
    expect(window.core!.ipc.invoke).not.toHaveBeenCalledWith('clock', 'eval', expect.anything())
    expect(navIds(ctrl)[0]).toBe('category:system')
  })
})
