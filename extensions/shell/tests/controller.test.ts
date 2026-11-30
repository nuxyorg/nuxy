// cspell:words Arama artı eder hava kere
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { ShellController } from '../controller.ts'
import { parseCoordinate } from '../utils.ts'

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

describe('ShellController handleItemClick execute actions', () => {
  it('opens the target tool when execute returns toolId', async () => {
    vi.mocked(window.core!.ipc.invoke).mockResolvedValue({
      success: true,
      data: { toolId: 'com.nuxy.download-manager', query: '' },
    })
    const ctrl = new ShellController(() => {})
    ctrl.tools.setTools([
      {
        id: 'com.nuxy.download-manager',
        manifest: {
          id: 'com.nuxy.download-manager',
          name: 'Download Manager',
          version: '1.0.0',
          type: 'tool',
        },
      },
    ] as never[])

    await ctrl.handleItemClick({
      id: 'com.nuxy.download-manager',
      title: 'Download https://example.com/file.js',
      execute: {
        channel: 'add_from_provider',
        payload: { url: 'https://example.com/file.js' },
      },
    })

    expect(window.core!.ipc.invoke).toHaveBeenCalledWith(
      'com.nuxy.download-manager',
      'add_from_provider',
      { url: 'https://example.com/file.js' },
      { callerExtId: 'com.nuxy.shell' }
    )
    expect(ctrl.state.activeTool).toBe('com.nuxy.download-manager')
  })
})

describe('ShellController handleItemClick execute hide', () => {
  it('hides the window when the execute result asks for it', async () => {
    const hide = vi.fn()
    ;(window.core as any).window = { hide }
    vi.mocked(window.core!.ipc.invoke).mockResolvedValue({
      success: true,
      data: { reminder: { id: 'r1' }, hide: true },
    })
    const ctrl = new ShellController(() => {})
    await ctrl.handleItemClick({
      id: 'com.nuxy.reminders',
      title: 'tea',
      execute: { channel: 'create', payload: { text: '10dk tea' } },
    })
    expect(hide).toHaveBeenCalledTimes(1)
    expect(ctrl.state.activeTool).toBeNull()
    delete (window.core as any).window
  })

  it('does not hide without the flag', async () => {
    const hide = vi.fn()
    ;(window.core as any).window = { hide }
    vi.mocked(window.core!.ipc.invoke).mockResolvedValue({ success: true, data: {} })
    const ctrl = new ShellController(() => {})
    await ctrl.handleItemClick({
      id: 'x',
      title: 'x',
      execute: { channel: 'run', payload: {} },
    })
    expect(hide).not.toHaveBeenCalled()
    delete (window.core as any).window
  })
})

describe('ShellController handleOmniKeyDown Enter', () => {
  const calcTool = {
    id: 'com.nuxy.calculator',
    manifest: {
      id: 'com.nuxy.calculator',
      name: 'Calculator',
      version: '1.0.0',
      type: 'tool',
    },
  }
  const emojiTool = {
    id: 'com.nuxy.emoji',
    manifest: {
      id: 'com.nuxy.emoji',
      name: 'Emoji Picker',
      version: '1.0.0',
      type: 'tool',
    },
  }

  it('opens the first list result when nothing is selected', () => {
    const ctrl = new ShellController(() => {})
    ctrl.tools.setTools([calcTool, emojiTool] as never[])
    ctrl.store.setState({ savedQuery: 'calc', query: 'calc', selectedIndex: -1 })
    ctrl.providers.recompute(ctrl.tools.tools, 'calc', [], {})

    const clickSpy = vi.spyOn(ctrl, 'handleItemClick').mockResolvedValue(undefined)
    const event = { key: 'Enter', preventDefault: vi.fn() } as unknown as KeyboardEvent

    ctrl.handleOmniKeyDown(event)

    expect(event.preventDefault).toHaveBeenCalled()
    expect(clickSpy).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'com.nuxy.calculator', isTool: true })
    )
  })

  it('uses the highlighted result when one is selected', () => {
    const ctrl = new ShellController(() => {})
    ctrl.tools.setTools([calcTool, emojiTool] as never[])
    ctrl.store.setState({ savedQuery: 'calc', query: 'calc', selectedIndex: 0 })
    ctrl.providers.recompute(ctrl.tools.tools, 'calc', [], {})

    const clickSpy = vi.spyOn(ctrl, 'handleItemClick').mockResolvedValue(undefined)
    const event = { key: 'Enter', preventDefault: vi.fn() } as unknown as KeyboardEvent

    ctrl.handleOmniKeyDown(event)

    expect(clickSpy).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'com.nuxy.calculator', isTool: true })
    )
  })

  it('routes to orchestrator only when there are no navigable results', async () => {
    vi.mocked(window.core!.ipc.invoke).mockResolvedValue({
      success: true,
      data: { ok: true, data: { toolCalled: 'com.nuxy.calculator', initialQuery: '' } },
    })
    const ctrl = new ShellController(() => {})
    ctrl.tools.setTools([calcTool, emojiTool] as never[])
    ctrl.tools.setOrchestrators([
      { id: 'com.nuxy.ai-orchestrator', manifest: { name: 'AI' } },
    ] as never[])
    ctrl.store.setState({ savedQuery: 'what is 2+2', query: 'what is 2+2', selectedIndex: -1 })
    ctrl.providers.recompute(ctrl.tools.tools, 'what is 2+2', [], {})

    const clickSpy = vi.spyOn(ctrl, 'handleItemClick').mockResolvedValue(undefined)
    const event = { key: 'Enter', preventDefault: vi.fn() } as unknown as KeyboardEvent

    ctrl.handleOmniKeyDown(event)

    expect(clickSpy).not.toHaveBeenCalled()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(window.core!.ipc.invoke).toHaveBeenCalledWith(
      'com.nuxy.ai-orchestrator',
      'route',
      { text: 'what is 2+2' },
      { callerExtId: 'com.nuxy.shell' }
    )
  })
})

describe('ShellController tryOrchestratorRoute', () => {
  const orchestrators = [{ id: 'com.nuxy.ai-orchestrator', manifest: { name: 'AI' } }]

  beforeEach(() => {
    vi.mocked(window.core!.ipc.invoke).mockReset()
  })

  it('unwraps ext:invoke success wrapper and opens routed tool', async () => {
    vi.mocked(window.core!.ipc.invoke).mockResolvedValue({
      success: true,
      data: { ok: true, data: { toolCalled: 'com.nuxy.calculator', initialQuery: '2+2' } },
    })
    const ctrl = new ShellController(() => {})
    ctrl.store.setState({ savedQuery: 'what is 2+2' })
    ctrl.tools.setOrchestrators(orchestrators as never[])
    await ctrl.tryOrchestratorRoute()
    expect(window.core!.ipc.invoke).toHaveBeenCalledWith(
      'com.nuxy.ai-orchestrator',
      'route',
      { text: 'what is 2+2' },
      { callerExtId: 'com.nuxy.shell' }
    )
    expect(ctrl.state.activeTool).toBe('com.nuxy.calculator')
    expect(ctrl.state.query).toBe('2+2')
  })

  it('does nothing when ipc returns success without routed tool', async () => {
    vi.mocked(window.core!.ipc.invoke).mockResolvedValue({
      success: true,
      data: { ok: true, data: null },
    })
    const ctrl = new ShellController(() => {})
    ctrl.store.setState({ savedQuery: 'hello' })
    ctrl.tools.setOrchestrators(orchestrators as never[])
    await ctrl.tryOrchestratorRoute()
    expect(ctrl.state.activeTool).toBeNull()
  })

  it('does nothing when orchestrators list is empty', async () => {
    const ctrl = new ShellController(() => {})
    ctrl.store.setState({ savedQuery: 'hello' })
    vi.mocked(window.core!.ipc.invoke).mockClear()
    await ctrl.tryOrchestratorRoute()
    expect(window.core!.ipc.invoke).not.toHaveBeenCalled()
  })

  it('puts a routed query in the omnibar for the providers', async () => {
    vi.mocked(window.core!.ipc.invoke).mockResolvedValue({
      success: true,
      data: { ok: true, data: { query: '8*84', tool: 'calculate' } },
    })
    const ctrl = new ShellController(() => {})
    ctrl.store.setState({ savedQuery: '8 kere 84 kaç eder?' })
    ctrl.tools.setOrchestrators(orchestrators as never[])
    await ctrl.tryOrchestratorRoute()
    expect(ctrl.state.activeTool).toBeNull()
    expect(ctrl.state.query).toBe('8*84')
    expect(ctrl.state.savedQuery).toBe('8*84')
  })

  it('shows the loading state while the orchestrator thinks', async () => {
    let answer: (v: unknown) => void = () => {}
    vi.mocked(window.core!.ipc.invoke).mockReturnValue(new Promise((r) => (answer = r)))
    const ctrl = new ShellController(() => {})
    ctrl.store.setState({ savedQuery: 'ankara hava' })
    ctrl.tools.setOrchestrators(orchestrators as never[])
    const pending = ctrl.tryOrchestratorRoute()
    expect(ctrl.state.routing).toBe(true)
    answer({ success: true, data: { ok: true, data: null } })
    await pending
    expect(ctrl.state.routing).toBe(false)
  })

  it('sends one request when Enter is pressed again while routing', async () => {
    let answer: (v: unknown) => void = () => {}
    vi.mocked(window.core!.ipc.invoke).mockReturnValue(new Promise((r) => (answer = r)))
    const ctrl = new ShellController(() => {})
    ctrl.store.setState({ savedQuery: 'ankara hava' })
    ctrl.tools.setOrchestrators(orchestrators as never[])
    const first = ctrl.tryOrchestratorRoute()
    await ctrl.tryOrchestratorRoute()
    answer({ success: true, data: { ok: true, data: null } })
    await first
    const routeCalls = vi.mocked(window.core!.ipc.invoke).mock.calls.filter((c) => c[1] === 'route')
    expect(routeCalls).toHaveLength(1)
  })

  it('drops a late answer when the user kept typing', async () => {
    let answer: (v: unknown) => void = () => {}
    vi.mocked(window.core!.ipc.invoke).mockReturnValue(new Promise((r) => (answer = r)))
    const ctrl = new ShellController(() => {})
    ctrl.store.setState({ savedQuery: '8 kere 84' })
    ctrl.tools.setOrchestrators(orchestrators as never[])
    const pending = ctrl.tryOrchestratorRoute()
    ctrl.store.setState({ savedQuery: '8 kere 84 artı 1' })
    answer({ success: true, data: { ok: true, data: { query: '8*84' } } })
    await pending
    expect(ctrl.state.query).not.toBe('8*84')
    expect(ctrl.state.routing).toBe(false)
  })

  it('clears the loading state when the call fails', async () => {
    vi.mocked(window.core!.ipc.invoke).mockRejectedValueOnce(new Error('IPC timeout'))
    const ctrl = new ShellController(() => {})
    ctrl.store.setState({ savedQuery: 'hava' })
    ctrl.tools.setOrchestrators(orchestrators as never[])
    await ctrl.tryOrchestratorRoute()
    expect(ctrl.state.routing).toBe(false)
  })
})

describe('ShellController commandPaletteActions', () => {
  it('adds status-bar hints that do not fit to Ctrl+K', () => {
    const ctrl = new ShellController(() => {})
    const run = vi.fn()
    ctrl.store.setState({
      bridge: {
        ...ctrl.store.getState().bridge,
        toolActions: [
          { id: 'tool:menu', label: 'Menu action', showInMenu: true, handler: () => {} },
        ],
        keyActionHints: [
          { id: 'a', label: 'Visible', hint: 'A', handler: () => {} },
          { id: 'b', label: 'Overflowed', hint: ['⌃', 'U'], handler: run },
        ],
      },
    })
    ctrl.tools.setTools([
      { id: 'tool', manifest: { id: 'tool', name: 'Tool', version: '1', type: 'tool' } },
    ] as never[])
    ctrl.tools.setActiveTool('tool')

    expect(ctrl.commandPaletteActions().map((a) => a.id)).toEqual(['tool:menu'])

    ctrl.setFooterVisibleCount(1)
    const ids = ctrl.commandPaletteActions().map((a) => a.id)
    expect(ids).toEqual(['tool:menu', 'b'])
    ctrl.commandPaletteActions()[1].handler!()
    expect(run).toHaveBeenCalledTimes(1)

    ctrl.setFooterVisibleCount(null)
    expect(ctrl.commandPaletteActions().map((a) => a.id)).toEqual(['tool:menu'])
  })

  it('includes caller.commands only when that tool is active', () => {
    const ctrl = new ShellController(() => {})
    ctrl.tools.setTools([
      {
        id: 'com.nuxy.nyaa',
        manifest: {
          id: 'com.nuxy.nyaa',
          name: 'Nyaa Search',
          version: '1.0.0',
          type: 'tool',
          caller: {
            commands: [
              { label: 'Nyaa settings', deeplink: 'nuxy://settings/extension/com.nuxy.nyaa' },
            ],
          },
        },
      },
      {
        id: 'com.nuxy.icon-browser',
        manifest: {
          id: 'com.nuxy.icon-browser',
          name: 'Icon Browser',
          version: '1.0.0',
          type: 'tool',
        },
      },
    ] as never[])

    expect(ctrl.commandPaletteActions()).toEqual([])

    ctrl.tools.setActiveTool('com.nuxy.nyaa')
    const actions = ctrl.commandPaletteActions()
    expect(actions).toHaveLength(1)
    expect(actions[0].label).toBe('Nyaa settings')

    actions[0].handler?.()
    expect(window.core!.deeplink!.dispatch).toHaveBeenCalledWith(
      'nuxy://settings/extension/com.nuxy.nyaa'
    )

    ctrl.tools.setActiveTool('com.nuxy.icon-browser')
    expect(ctrl.commandPaletteActions()).toEqual([])
  })

  it('combines caller commands with the active tool bridge actions', () => {
    const ctrl = new ShellController(() => {})
    ctrl.store.setState({
      bridge: {
        ...ctrl.store.getState().bridge,
        toolActions: [{ id: 'tool:foo', label: 'Foo action', handler: () => {} }],
      },
    })
    ctrl.tools.setTools([
      {
        id: 'com.nuxy.nyaa',
        manifest: {
          id: 'com.nuxy.nyaa',
          name: 'Nyaa Search',
          version: '1.0.0',
          type: 'tool',
          caller: {
            commands: [
              { label: 'Nyaa settings', deeplink: 'nuxy://settings/extension/com.nuxy.nyaa' },
            ],
          },
        },
      },
    ] as never[])
    ctrl.tools.setActiveTool('com.nuxy.nyaa')

    const actions = ctrl.commandPaletteActions()
    expect(actions.map((a) => a.label)).toEqual(['Foo action', 'Nyaa settings'])
  })

  it('auto-synthesizes a settings entry for a tool with entry.settings and no manual caller command', () => {
    const ctrl = new ShellController(() => {})
    ctrl.tools.setTools([
      {
        id: 'com.nuxy.download-manager',
        manifest: {
          id: 'com.nuxy.download-manager',
          name: 'Download Manager',
          version: '1.0.0',
          type: 'tool',
          entry: { settings: 'settings.json' },
        },
      },
    ] as never[])
    ctrl.tools.setActiveTool('com.nuxy.download-manager')

    const actions = ctrl.commandPaletteActions()
    expect(actions.map((a) => a.id)).toContain('auto-settings')

    const settingsAction = actions.find((a) => a.id === 'auto-settings')
    settingsAction?.handler?.()
    expect(window.core!.deeplink!.dispatch).toHaveBeenCalledWith(
      'nuxy://settings/extension/com.nuxy.download-manager'
    )
  })
})

describe('ShellController Ctrl+. settings shortcut wiring', () => {
  it('exposes a settings deeplink for the active tool when it declares entry.settings', () => {
    const ctrl = new ShellController(() => {})
    ctrl.tools.setTools([
      {
        id: 'com.nuxy.download-manager',
        manifest: {
          id: 'com.nuxy.download-manager',
          name: 'Download Manager',
          version: '1.0.0',
          type: 'tool',
          entry: { settings: 'settings.json' },
        },
      },
    ] as never[])

    expect(ctrl['_activeToolSettingsDeeplink']()).toBeNull()
    ctrl.tools.setActiveTool('com.nuxy.download-manager')
    expect(ctrl['_activeToolSettingsDeeplink']()).toBe(
      'nuxy://settings/extension/com.nuxy.download-manager'
    )
  })
})

describe('ShellController tool search placeholder', () => {
  beforeEach(() => {
    vi.mocked(window.core!.ipc.invoke).mockReset()
    vi.mocked(window.core!.shell!.resetToolState).mockClear()
    vi.mocked(window.core!.shell!.setSearchPlaceholder).mockClear()
  })

  it('loads placeholder from kernel when a tool becomes active', async () => {
    vi.mocked(window.core!.ipc.invoke).mockResolvedValue({
      success: true,
      data: { translations: { 'search.placeholder': 'Search through Nyaa' } },
    })
    const ctrl = new ShellController(() => {})
    ctrl.tools.setActiveTool('com.nuxy.nyaa')
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(window.core!.shell!.resetToolState).toHaveBeenCalledWith({
      clearSearchPlaceholder: false,
    })
    expect(window.core!.ipc.invoke).toHaveBeenCalledWith('kernel', 'getExtensionTranslations', {
      extId: 'com.nuxy.nyaa',
    })
    expect(window.core!.shell!.setSearchPlaceholder).toHaveBeenCalledWith('Search through Nyaa')
  })

  it('clears placeholder when returning to shell', async () => {
    const ctrl = new ShellController(() => {})
    ctrl.tools.setActiveTool('com.nuxy.nyaa')
    vi.mocked(window.core!.shell!.resetToolState).mockClear()
    ctrl.tools.setActiveTool(null)
    expect(window.core!.shell!.resetToolState).toHaveBeenCalledWith({
      clearSearchPlaceholder: true,
    })
  })
})

describe('ShellController handleOmniKeyDown provider cards', () => {
  it('navigates to provider result cards and copies on Enter', async () => {
    vi.useFakeTimers()
    vi.mocked(window.core!.ipc.invoke).mockResolvedValue({
      success: true,
      data: { items: [{ id: 'calc-result', title: '= 4', value: '4' }] },
    })

    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.assign(navigator, { clipboard: { writeText } })

    const ctrl = new ShellController(() => {})
    ctrl.providers.setProviders([
      { id: 'com.nuxy.calculator', manifest: { name: 'Calculator', providerType: 'result' } },
    ] as never[])
    ctrl.store.setState({ savedQuery: '2+2', query: '2+2', selectedIndex: -1 })
    ctrl.providers.sync('2+2', null, [], [])
    vi.runAllTimers()
    await Promise.resolve()
    await Promise.resolve()

    expect(ctrl.providers.navigableResults).toHaveLength(1)

    const down = { key: 'ArrowDown', preventDefault: vi.fn() } as unknown as KeyboardEvent
    ctrl.handleOmniKeyDown(down)
    expect(ctrl.store.getState().selectedIndex).toBe(0)

    const enter = { key: 'Enter', preventDefault: vi.fn() } as unknown as KeyboardEvent
    ctrl.handleOmniKeyDown(enter)

    expect(writeText).toHaveBeenCalledWith('4')
    expect(ctrl.store.getState().copiedId).toBe('calc-result')
    vi.useRealTimers()
  })
})

describe('ShellController handleOmniKeyDown wrapped query', () => {
  async function ctrlWithResult() {
    vi.useFakeTimers()
    vi.mocked(window.core!.ipc.invoke).mockResolvedValue({
      success: true,
      data: { items: [{ id: 'calc-result', title: '= 4', value: '4' }] },
    })
    const ctrl = new ShellController(() => {})
    ctrl.providers.setProviders([
      { id: 'com.nuxy.calculator', manifest: { name: 'Calculator', providerType: 'result' } },
    ] as never[])
    ctrl.store.setState({ savedQuery: '2+2', query: '2+2', selectedIndex: -1 })
    ctrl.providers.sync('2+2', null, [], [])
    vi.runAllTimers()
    await Promise.resolve()
    await Promise.resolve()
    vi.useRealTimers()
    const input = {
      value: 'a question long enough to wrap',
      wrap: 'soft',
      selectionStart: 0,
      selectionEnd: 0,
      setSelectionRange(start: number, end: number) {
        this.selectionStart = start
        this.selectionEnd = end
      },
    }
    ctrl.refs.input = input as unknown as HTMLTextAreaElement
    return { ctrl, input }
  }
  const arrow = (key: string) =>
    ({ key, preventDefault: vi.fn() }) as unknown as KeyboardEvent & {
      preventDefault: ReturnType<typeof vi.fn>
    }

  it('lets ArrowUp/ArrowDown move the caret inside the wrapped text', async () => {
    const { ctrl, input } = await ctrlWithResult()
    input.setSelectionRange(5, 5)
    const down = arrow('ArrowDown')
    ctrl.handleOmniKeyDown(down)
    expect(down.preventDefault).not.toHaveBeenCalled()
    expect(ctrl.store.getState().selectedIndex).toBe(-1)
    const up = arrow('ArrowUp')
    ctrl.handleOmniKeyDown(up)
    expect(up.preventDefault).not.toHaveBeenCalled()
  })

  it('moves into the list with ArrowDown once the caret is at the end', async () => {
    const { ctrl, input } = await ctrlWithResult()
    input.setSelectionRange(input.value.length, input.value.length)
    const down = arrow('ArrowDown')
    ctrl.handleOmniKeyDown(down)
    expect(down.preventDefault).toHaveBeenCalled()
    expect(ctrl.store.getState().selectedIndex).toBe(0)
  })

  it('keeps navigating the list while a result is selected', async () => {
    const { ctrl, input } = await ctrlWithResult()
    input.setSelectionRange(5, 5)
    ctrl.store.setState({ selectedIndex: 0 })
    const up = arrow('ArrowUp')
    ctrl.handleOmniKeyDown(up)
    expect(up.preventDefault).toHaveBeenCalled()
    expect(ctrl.store.getState().selectedIndex).toBe(-1)
  })
})

describe('ShellController returnToShell selection', () => {
  const angrysearchTool = {
    id: 'com.nuxy.angrysearch',
    manifest: { id: 'com.nuxy.angrysearch', name: 'ANGRYsearch', version: '1.0.0', type: 'tool' },
  }
  const stremioTool = {
    id: 'com.nuxy.stremio',
    manifest: { id: 'com.nuxy.stremio', name: 'Stremio Arama', version: '1.0.0', type: 'tool' },
  }

  beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0)
      return 0
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('selects the exiting tool instead of the first list item', () => {
    const ctrl = new ShellController(() => {})
    vi.spyOn(ctrl, 'ensureShellFocus').mockImplementation(() => {})
    ctrl.tools.setTools([angrysearchTool, stremioTool] as never[])
    ctrl.providers.recompute(ctrl.tools.tools, '', [], {})
    ctrl.tools.setActiveTool('com.nuxy.stremio')

    ctrl.returnToShell()

    // Home drills into the tool's category so its row can be selected.
    expect(ctrl.activeCategory).toBe('utilities')
    expect(ctrl.store.getState().selectedIndex).toBeGreaterThanOrEqual(0)
    expect(ctrl.providers.navigableResults[ctrl.store.getState().selectedIndex]?.id).toBe(
      'com.nuxy.stremio'
    )
  })
})

describe('ShellController returnToShell scroll restore', () => {
  const tools = ['a', 'b', 'c'].map((n) => ({
    id: `com.test.${n}`,
    manifest: { id: `com.test.${n}`, name: n, version: '1', type: 'tool' },
  }))
  let frames: Array<FrameRequestCallback>
  const flush = () => {
    for (let i = 0; i < 20 && frames.length > 0; i++) {
      const pending = frames
      frames = []
      for (const cb of pending) cb(0)
    }
  }

  beforeEach(() => {
    frames = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      frames.push(cb)
      return frames.length
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function panel(scrollTop: number, scrollHeight = 1000, clientHeight = 400) {
    let top = 0
    const el = {
      scrollHeight,
      clientHeight,
      get scrollTop() {
        return top
      },
      set scrollTop(v: number) {
        top = Math.max(0, Math.min(v, el.scrollHeight - el.clientHeight))
      },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      querySelector: () => null,
      getBoundingClientRect: () => ({ top: 0 }),
    }
    el.scrollTop = scrollTop
    return el
  }
  const asEl = (el: ReturnType<typeof panel>) => el as unknown as HTMLElement

  it('lands back at the bottom even when the panel springs and its content grows late', () => {
    const ctrl = new ShellController(() => {})
    vi.spyOn(ctrl, 'ensureShellFocus').mockImplementation(() => {})
    ctrl.tools.setTools(tools as never[])
    ctrl.providers.recompute(ctrl.tools.tools, '', [], {})
    ctrl.refs.resultsPanel = asEl(panel(600)) // scrolled to the end
    // Arrowed down to the row: the omnibar mirrors its title (query), savedQuery stays ''.
    ctrl.refs.selectionSource = 'nav'
    ctrl.setSelectedIndex(ctrl.providers.navigableResults.findIndex((r) => r.id === 'com.test.c'))
    ctrl.query.setQuery('c')

    ctrl.openTool('com.test.c')
    ctrl.refs.resultsPanel = null // panel unmounts while the tool is open
    ctrl.returnToShell()
    // Re-created panel: still tool-tall, provider results not back yet.
    const fresh = panel(0, 800, 600)
    ctrl.refs.resultsPanel = asEl(fresh)
    flush()
    fresh.clientHeight = 400 // height spring settled
    fresh.scrollHeight = 1200 // provider zone opened
    flush()

    expect(fresh.scrollTop).toBe(800)
  })

  it('does not restore a filtered list scroll onto the main screen', () => {
    const ctrl = new ShellController(() => {})
    vi.spyOn(ctrl, 'ensureShellFocus').mockImplementation(() => {})
    ctrl.tools.setTools(tools as never[])
    ctrl.providers.recompute(ctrl.tools.tools, '', [], {})
    ctrl.query.handleChange('c')
    ctrl.refs.resultsPanel = asEl(panel(480))

    ctrl.openTool('com.test.c')
    ctrl.returnToShell()
    const fresh = panel(0)
    ctrl.refs.resultsPanel = asEl(fresh)
    flush()

    expect(fresh.scrollTop).toBe(0)
  })
})

describe('ShellController recent tools while the window stays open', () => {
  const tools = ['a', 'b', 'c'].map((n) => ({
    id: `com.test.${n}`,
    manifest: { id: `com.test.${n}`, name: n, version: '1', type: 'tool' },
  }))

  let prevInvoke: ((...args: never[]) => unknown) | undefined

  beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', () => 0)
    prevInvoke = vi.mocked(window.core!.ipc.invoke).getMockImplementation()
    vi.mocked(window.core!.ipc.invoke).mockImplementation(async (_ext, channel) => {
      if (channel === 'recordToolUsed') return { success: true, data: ['com.test.c'] }
      return { success: false }
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.mocked(window.core!.ipc.invoke).mockImplementation(prevInvoke as never)
  })

  it('keeps the main screen order until the next show, so Esc lands where the tool was', async () => {
    const ctrl = new ShellController(() => {})
    vi.spyOn(ctrl, 'ensureShellFocus').mockImplementation(() => {})
    ctrl.tools.setTools(tools as never[])
    ctrl.enterCategory('utilities')
    const lastIndex = ctrl.providers.navigableResults.findIndex((r) => r.id === 'com.test.c')
    expect(lastIndex).toBeGreaterThanOrEqual(0)

    ctrl.openTool('com.test.c')
    await new Promise((r) => setTimeout(r, 0))
    expect(ctrl.tools.recentToolIds).toEqual([])

    ctrl.returnToShell()
    expect(ctrl.activeCategory).toBe('utilities')
    expect(ctrl.store.getState().selectedIndex).toBe(lastIndex)

    ctrl.resetForShow()
    expect(ctrl.tools.recentToolIds).toEqual(['com.test.c'])
  })
})

describe('ShellController returnToShell positioning', () => {
  beforeEach(() => {
    window.innerHeight = 600
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0)
      return 0
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('recenters using live content height after reset, not stale restingHeight', () => {
    let phase: 'tool' | 'shell' = 'tool'
    const container = {
      get offsetHeight() {
        return phase === 'tool' ? 600 : 320
      },
      offsetWidth: 800,
    } as HTMLElement

    const ctrl = new ShellController(() => {})
    ctrl.refs.container = container
    ctrl.refs.cfg = {
      windowWidth: 800,
      windowMaxHeight: 600,
      windowPosition: '1/2, 1/2',
      opacity: 1,
      theme: 'dark',
      zoom: '100%',
      font: 'system',
      holdMs: 'long',
    }
    ctrl.win.recordRestingHeight(180)
    ctrl.tools.setActiveTool('com.nuxy.download-manager')

    const originalSetState = ctrl.store.setState.bind(ctrl.store)
    ctrl.store.setState = (partial) => {
      phase = 'shell'
      return originalSetState(partial)
    }

    const animatePositionSpy = vi.spyOn(ctrl.win, 'animatePosition')
    vi.spyOn(ctrl.win, 'animateToHeight').mockImplementation((_toH, _fromH, cb) => {
      cb?.()
    })
    vi.spyOn(ctrl, 'ensureShellFocus').mockImplementation(() => {})

    ctrl.returnToShell()

    const expectedY = parseCoordinate('1/2', 600, 320)
    const staleY = parseCoordinate('1/2', 600, 180)
    expect(expectedY).not.toBe(staleY)

    const yValues = animatePositionSpy.mock.calls.map(([pos]) => pos.y)
    expect(yValues).toContain(expectedY)
    expect(yValues).not.toContain(staleY)
    expect(ctrl.win.restingHeight).toBe(320)
  })

  it('recenters again after the height animation completes', () => {
    let phase: 'tool' | 'shell' = 'tool'
    const container = {
      get offsetHeight() {
        return phase === 'tool' ? 600 : 320
      },
      offsetWidth: 800,
    } as HTMLElement

    const ctrl = new ShellController(() => {})
    ctrl.refs.container = container
    ctrl.refs.cfg = {
      windowWidth: 800,
      windowMaxHeight: 600,
      windowPosition: '1/2, 1/2',
      opacity: 1,
      theme: 'dark',
      zoom: '100%',
      font: 'system',
      holdMs: 'long',
    }
    ctrl.win.recordRestingHeight(180)
    ctrl.tools.setActiveTool('com.nuxy.download-manager')

    const originalSetState = ctrl.store.setState.bind(ctrl.store)
    ctrl.store.setState = (partial) => {
      phase = 'shell'
      return originalSetState(partial)
    }

    const animatePositionSpy = vi.spyOn(ctrl.win, 'animatePosition')
    let capturedComplete: (() => void) | undefined
    vi.spyOn(ctrl.win, 'animateToHeight').mockImplementation((_toH, _fromH, cb) => {
      capturedComplete = cb
    })
    vi.spyOn(ctrl, 'ensureShellFocus').mockImplementation(() => {})

    ctrl.returnToShell()

    expect(capturedComplete).toBeTypeOf('function')
    expect(animatePositionSpy).toHaveBeenCalledTimes(1)

    capturedComplete!()

    const expectedY = parseCoordinate('1/2', 600, 320)
    expect(animatePositionSpy).toHaveBeenCalledTimes(2)
    expect(animatePositionSpy.mock.calls[1][0].y).toBe(expectedY)
  })
})

describe('ShellController auto-sized tools', () => {
  const cfg = {
    windowWidth: 800,
    windowMaxHeight: 600,
    windowPosition: '1/2, 1/2',
    opacity: 1,
    theme: 'dark',
    zoom: '100%',
    font: 'system',
    holdMs: 'long' as const,
  }

  beforeEach(() => {
    window.innerWidth = 1920
    window.innerHeight = 1080
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0)
      return 0
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function setup() {
    const container = { offsetHeight: 180, offsetWidth: 800 } as HTMLElement
    const ctrl = new ShellController(() => {})
    ctrl.refs.container = container
    ctrl.refs.toolHost = { firstElementChild: {} } as HTMLElement
    ctrl.refs.cfg = cfg
    ctrl.store.setState({ settings: cfg })
    ctrl.tools.setTools([
      {
        id: 'com.nuxy.power',
        manifest: {
          id: 'com.nuxy.power',
          name: 'Power',
          version: '1.0.0',
          type: 'tool',
          behavior: { windowSize: { width: 'auto', height: 'auto' } },
        },
      },
      {
        id: 'com.nuxy.notes',
        manifest: { id: 'com.nuxy.notes', name: 'Notes', version: '1.0.0', type: 'tool' },
      },
    ] as never[])
    vi.spyOn(ctrl, 'ensureShellFocus').mockImplementation(() => {})
    const heightSpy = vi
      .spyOn(ctrl.win, 'animateToHeight')
      .mockImplementation((_t, _f, cb) => cb?.())
    const posSpy = vi.spyOn(ctrl.win, 'animatePosition')
    const measureSpy = vi
      .spyOn(ctrl, 'measureToolNaturalSize')
      .mockReturnValue({ width: 440, height: 280 })
    // Main screen not measurable by default (falls back to windowWidth).
    const homeMeasureSpy = vi.spyOn(ctrl, 'measureHomeNaturalSize').mockReturnValue(null)
    return { ctrl, container, heightSpy, posSpy, measureSpy, homeMeasureSpy }
  }

  it('does not grow to windowMaxHeight when opening an auto-sized tool', () => {
    const { ctrl, heightSpy } = setup()
    ctrl.openTool('com.nuxy.power')
    expect(heightSpy.mock.calls.map((c) => c[0])).not.toContain(600)
    // Holds the current height until the content is measured — no jump to windowMaxHeight.
    expect(ctrl.win.toolSize).toEqual({ width: null, height: 180 })
    expect(ctrl.containerStyle().height).toBe('180px')
  })

  it('animates to the measured size and recenters on it', () => {
    const { ctrl, heightSpy, posSpy } = setup()
    ctrl.openTool('com.nuxy.power')
    ctrl.syncToolAutoSize()
    expect(ctrl.win.toolSize).toEqual({ width: 440, height: 280 })
    expect(heightSpy).toHaveBeenLastCalledWith(280, expect.any(Number))
    expect(posSpy).toHaveBeenLastCalledWith({
      x: parseCoordinate('1/2', 1920, 440),
      y: parseCoordinate('1/2', 1080, 280),
    })
  })

  it('animates width with the spring, starting together with the position', () => {
    const { ctrl, container } = setup()
    const widthSpy = vi.spyOn(ctrl.win, 'animateToWidth')
    ctrl.openTool('com.nuxy.power')
    ;(container as any).offsetWidth = 800
    ctrl.syncToolAutoSize()
    expect(widthSpy).toHaveBeenLastCalledWith(440, 800)
  })

  it('animates width back to windowWidth when returning to the shell', () => {
    const { ctrl, container } = setup()
    ctrl.openTool('com.nuxy.power')
    ctrl.syncToolAutoSize()
    ;(container as any).offsetWidth = 440
    const holdSpy = vi.spyOn(ctrl.win, 'holdWidth')
    const widthSpy = vi.spyOn(ctrl.win, 'animateToWidth')
    ctrl.returnToShell()
    expect(holdSpy).toHaveBeenCalledWith(440)
    expect(widthSpy).toHaveBeenLastCalledWith(800, 440)
    // Height completion (finishReturn) must not restart the width spring from 440.
    expect(widthSpy).toHaveBeenCalledTimes(1)
  })

  it('springs straight to the main screen auto width when returning (no windowWidth detour)', () => {
    const { ctrl, container, posSpy, homeMeasureSpy } = setup()
    ctrl.openTool('com.nuxy.power')
    ctrl.syncToolAutoSize()
    ;(container as any).offsetWidth = 440
    homeMeasureSpy.mockReturnValue({ width: 520, height: 300 })
    const widthSpy = vi.spyOn(ctrl.win, 'animateToWidth')
    ctrl.returnToShell()
    expect(widthSpy).toHaveBeenCalledTimes(1)
    expect(widthSpy).toHaveBeenLastCalledWith(520, 440)
    expect(widthSpy.mock.calls.map((c) => c[0])).not.toContain(800)
    expect(ctrl.win.toolSize).toEqual({ width: 520, height: null })
    expect(posSpy.mock.calls.at(-1)![0].x).toBe(parseCoordinate('1/2', 1920, 520))
    // The main screen's own re-fit then finds nothing to change.
    ctrl.syncHomeAutoSize()
    expect(widthSpy).toHaveBeenCalledTimes(1)
  })

  it('keeps the minimum auto width when returning to a narrow main screen', () => {
    const { ctrl, container, homeMeasureSpy } = setup()
    ctrl.openTool('com.nuxy.power')
    ctrl.syncToolAutoSize()
    ;(container as any).offsetWidth = 440
    homeMeasureSpy.mockReturnValue({ width: 289, height: 300 })
    const widthSpy = vi.spyOn(ctrl.win, 'animateToWidth')
    ctrl.returnToShell()
    expect(widthSpy).toHaveBeenLastCalledWith(360, 440)
  })

  it('returns to windowWidth once the user has dragged the window', () => {
    const { ctrl, container, homeMeasureSpy } = setup()
    ctrl.openTool('com.nuxy.power')
    ctrl.syncToolAutoSize()
    ;(container as any).offsetWidth = 440
    ctrl.refs.hasDragged = true
    homeMeasureSpy.mockReturnValue({ width: 520, height: 300 })
    const widthSpy = vi.spyOn(ctrl.win, 'animateToWidth')
    ctrl.returnToShell()
    expect(widthSpy).toHaveBeenLastCalledWith(800, 440)
    expect(ctrl.win.toolSize).toBeNull()
  })

  it('does nothing when the measured size has not changed', () => {
    const { ctrl, heightSpy } = setup()
    ctrl.openTool('com.nuxy.power')
    ctrl.syncToolAutoSize()
    const calls = heightSpy.mock.calls.length
    ctrl.syncToolAutoSize()
    expect(heightSpy.mock.calls.length).toBe(calls)
  })

  it('ignores auto sizing for tools without windowSize', () => {
    const { ctrl, measureSpy } = setup()
    ctrl.openTool('com.nuxy.notes')
    ctrl.syncToolAutoSize()
    expect(measureSpy).not.toHaveBeenCalled()
    expect(ctrl.win.toolSize).toBeNull()
  })

  it('clears the tool size when switching to a regular tool', () => {
    const { ctrl, heightSpy } = setup()
    ctrl.openTool('com.nuxy.power')
    ctrl.syncToolAutoSize()
    ctrl.openTool('com.nuxy.notes')
    expect(ctrl.win.toolSize).toBeNull()
    expect(heightSpy).toHaveBeenLastCalledWith(600, expect.any(Number))
  })

  it('clears the tool size and recenters on windowWidth when returning to the shell', () => {
    const { ctrl, posSpy } = setup()
    ctrl.openTool('com.nuxy.power')
    ctrl.syncToolAutoSize()
    ctrl.returnToShell()
    expect(ctrl.win.toolSize).toBeNull()
    expect(posSpy.mock.calls.at(-1)![0].x).toBe(parseCoordinate('1/2', 1920, 800))
  })

  it('clears the tool size when the active tool is reset by any path (e.g. shell-reset)', () => {
    const { ctrl } = setup()
    ctrl.openTool('com.nuxy.power')
    ctrl.syncToolAutoSize()
    ctrl.tools.setActiveTool(null)
    expect(ctrl.win.toolSize).toBeNull()
    expect(ctrl.win.effectiveSize).toEqual({ width: null, height: null })
  })

  it('resetForShow closes the tool with no visible motion (no wide-then-shrink on open)', () => {
    const { ctrl } = setup()
    ctrl.openTool('com.nuxy.power')
    ctrl.syncToolAutoSize()
    const snapSpy = vi.spyOn(ctrl.win, 'snapMotionFor')
    ctrl.store.setState({ isInitialLoad: false })
    ctrl.resetForShow()
    expect(ctrl.tools.activeTool).toBeNull()
    expect(ctrl.win.toolSize).toBeNull()
    // No CSS width transition while the main screen re-fits its width.
    expect(ctrl.store.getState().isInitialLoad).toBe(true)
    expect(snapSpy).toHaveBeenCalled()
  })

  it('grows/shrinks the main screen height recentered when the selection enters/leaves the list', () => {
    const { ctrl, heightSpy, posSpy } = setup()
    const measure = vi.spyOn(ctrl, 'measureHomeHeight').mockReturnValue(420)
    ctrl.store.setState({ isInitialLoad: false })
    ;(ctrl as unknown as { _bindHomeHeightAnimation: () => void })._bindHomeHeightAnimation()
    ctrl.store.setState({ selectedIndex: 0 })
    // Height and position springs start in the same frame: it grows up and down, centered.
    expect(measure).toHaveBeenCalledWith(true)
    expect(heightSpy).toHaveBeenLastCalledWith(420, 180)
    expect(posSpy.mock.calls.at(-1)![0].y).toBe(parseCoordinate('', 1080, 420))
    // Moving within the list changes nothing.
    heightSpy.mockClear()
    ctrl.store.setState({ selectedIndex: 2 })
    expect(heightSpy).not.toHaveBeenCalled()
    // Back to the omnibar: shrinks, recentered.
    measure.mockReturnValue(300)
    ctrl.store.setState({ selectedIndex: -1 })
    expect(measure).toHaveBeenLastCalledWith(false)
    expect(heightSpy).toHaveBeenLastCalledWith(300, 180)
  })

  it('recenters on the settled height when results for the same query arrive after the switch', () => {
    const { ctrl, heightSpy, posSpy } = setup()
    const measure = vi.spyOn(ctrl, 'measureHomeHeight').mockReturnValue(182)
    ctrl.store.setState({ isInitialLoad: false, selectedIndex: -1 })
    ;(ctrl as unknown as { _bindHomeHeightAnimation: () => void })._bindHomeHeightAnimation()
    // Typing expands search mode before providers answer (partial height).
    ctrl.store.setState({ query: 'Agent Usagea', savedQuery: 'Agent Usagea' })
    expect(heightSpy).toHaveBeenLastCalledWith(182, 180)
    // The results land: the content grows, so the target was too small — follow it.
    measure.mockReturnValue(232)
    ctrl.syncHomeFollowHeight()
    expect(heightSpy).toHaveBeenLastCalledWith(232, 182)
    expect(posSpy.mock.calls.at(-1)![0].y).toBe(parseCoordinate('', 1080, 232))
    // Unchanged height: nothing more.
    heightSpy.mockClear()
    ctrl.syncHomeFollowHeight()
    expect(heightSpy).not.toHaveBeenCalled()
    // A new query ends the switch: plain typing keeps the window where it is.
    ctrl.store.setState({ query: 'Agent Usageab', savedQuery: 'Agent Usageab' })
    measure.mockReturnValue(300)
    ctrl.syncHomeFollowHeight()
    expect(heightSpy).not.toHaveBeenCalled()
  })

  it('a pasted image ends the follow: the window does not move when the list narrows', () => {
    const { ctrl, heightSpy } = setup()
    const measure = vi.spyOn(ctrl, 'measureHomeHeight').mockReturnValue(420)
    ctrl.store.setState({ isInitialLoad: false })
    ;(ctrl as unknown as { _bindHomeHeightAnimation: () => void })._bindHomeHeightAnimation()
    ctrl.store.setState({ selectedIndex: 0 })
    measure.mockReturnValue(182)
    ctrl.store.setState({ selectedIndex: -1 })
    expect(heightSpy).toHaveBeenLastCalledWith(182, 180)
    // Paste keeps the query text, but the home sections give way to the attachment mode.
    ctrl.query.addAttachment({ id: 'a1', path: '/tmp/a.png', mime: 'image/png' } as never)
    ;(ctrl as unknown as { _afterAttachmentsChange: () => void })._afterAttachmentsChange()
    heightSpy.mockClear()
    measure.mockReturnValue(90)
    ctrl.syncHomeFollowHeight()
    expect(heightSpy).not.toHaveBeenCalled()
  })

  it('keeps the grow recentered when a width re-fit repositions mid-spring', () => {
    const { ctrl, heightSpy, posSpy } = setup()
    heightSpy.mockRestore() // real height spring
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb))
    vi.spyOn(ctrl, 'measureHomeHeight').mockReturnValue(420)
    ctrl.store.setState({ isInitialLoad: false })
    ;(ctrl as unknown as { _bindHomeHeightAnimation: () => void })._bindHomeHeightAnimation()
    ctrl.store.setState({ selectedIndex: 0 })
    frames.shift()!(0) // the grow step: starts the height spring (180 → 420)
    expect(ctrl.win.isAnimatingHeight).toBe(true)
    // e.g. syncHomeAutoSize after the omnibar shows the selected title.
    ;(ctrl as unknown as { _sync: { updatePosition: (f: boolean) => void } })._sync.updatePosition(
      true
    )
    expect(posSpy.mock.calls.at(-1)![0].y).toBe(parseCoordinate('', 1080, 420))
  })

  it('animates the first move into the list even right after opening (ends the no-motion window)', () => {
    const { ctrl, heightSpy, posSpy } = setup()
    vi.spyOn(ctrl, 'measureHomeHeight').mockReturnValue(420)
    ctrl.store.setState({ isInitialLoad: true })
    ctrl.win.snapMotionFor(500)
    const snapSpy = vi.spyOn(ctrl.win, 'snapMotionFor')
    ;(ctrl as unknown as { _bindHomeHeightAnimation: () => void })._bindHomeHeightAnimation()
    heightSpy.mockClear()
    ctrl.store.setState({ selectedIndex: 0 })
    expect(ctrl.store.getState().isInitialLoad).toBe(false)
    expect(heightSpy).toHaveBeenLastCalledWith(420, 180)
    expect(posSpy.mock.calls.at(-1)![0].y).toBe(parseCoordinate('', 1080, 420))
    // Width/position spring again too (the snap window is closed).
    expect(snapSpy).toHaveBeenLastCalledWith(0)
  })

  it('does not animate the height when the show reset moves the selection back', () => {
    const { ctrl, heightSpy } = setup()
    vi.spyOn(ctrl, 'measureHomeHeight').mockReturnValue(420)
    ctrl.store.setState({ isInitialLoad: false })
    ;(ctrl as unknown as { _bindHomeHeightAnimation: () => void })._bindHomeHeightAnimation()
    ctrl.store.setState({ selectedIndex: 0 })
    heightSpy.mockClear()
    ctrl.resetForShow()
    expect(heightSpy).not.toHaveBeenCalled()
    expect(ctrl.store.getState().isInitialLoad).toBe(true)
  })

  it('leaves the height change to returnToShell when coming back from a tool', () => {
    const { ctrl, heightSpy } = setup()
    const measure = vi.spyOn(ctrl, 'measureHomeHeight').mockReturnValue(420)
    ctrl.store.setState({ isInitialLoad: false })
    ;(ctrl as unknown as { _bindHomeHeightAnimation: () => void })._bindHomeHeightAnimation()
    ctrl.openTool('com.nuxy.notes')
    heightSpy.mockClear()
    ctrl.returnToShell({ selectedIndex: 1 })
    expect(measure).not.toHaveBeenCalled()
    expect(heightSpy.mock.calls.every((c) => c[0] !== 420)).toBe(true)
  })

  it('expands the main screen height cap for list selection or a non-empty query', () => {
    const { ctrl } = setup()
    ctrl.store.setState({ selectedIndex: -1, savedQuery: '', query: '' })
    expect(ctrl.containerStyle()['--shell-home-max-height']).toBe('320px')
    ctrl.store.setState({ selectedIndex: 0 })
    expect(ctrl.containerStyle()['--shell-home-max-height']).toBe('520px')
    // Search mode stays expanded even with the omnibar focused — ArrowDown must not
    // flip the 320→480 cap (that jump recenters the whole panel).
    ctrl.store.setState({ selectedIndex: -1, savedQuery: 'la', query: 'la' })
    expect(ctrl.containerStyle()['--shell-home-max-height']).toBe('520px')
    ctrl.store.setState({ selectedIndex: 0 })
    expect(ctrl.containerStyle()['--shell-home-max-height']).toBe('520px')
  })

  it('does not spring height when ArrowDown selects a result under an existing query', () => {
    const { ctrl, heightSpy } = setup()
    vi.spyOn(ctrl, 'measureHomeHeight').mockReturnValue(420)
    ctrl.store.setState({ isInitialLoad: false, selectedIndex: -1, savedQuery: 'la', query: 'la' })
    ;(ctrl as unknown as { _bindHomeHeightAnimation: () => void })._bindHomeHeightAnimation()
    heightSpy.mockClear()
    // Same as ↓ into the first result: already expanded for the query, so no grow.
    ctrl.store.setState({ selectedIndex: 0 })
    expect(heightSpy).not.toHaveBeenCalled()
  })

  it('beginShow stops motion right when the window is shown (before shell-reset arrives)', () => {
    const { ctrl } = setup()
    const finish = vi.fn()
    ;(ctrl.refs.container as unknown as { getAnimations: () => unknown[] }).getAnimations = () => [
      { finish },
    ]
    const snapSpy = vi.spyOn(ctrl.win, 'snapMotionFor')
    ctrl.store.setState({ isInitialLoad: false })
    ctrl.beginShow()
    expect(snapSpy).toHaveBeenCalled()
    expect(ctrl.store.getState().isInitialLoad).toBe(true)
    // A width transition started while hidden (no frames) must not play on show.
    expect(finish).toHaveBeenCalled()
  })

  it('waits until the tool element is mounted before measuring', () => {
    const { ctrl, measureSpy } = setup()
    ctrl.openTool('com.nuxy.power')
    ctrl.refs.toolHost = { firstElementChild: null } as unknown as HTMLElement
    ctrl.syncToolAutoSize()
    expect(measureSpy).not.toHaveBeenCalled()
  })

  it('cancels a running height animation when the tool is closed', () => {
    const { ctrl } = setup()
    ctrl.openTool('com.nuxy.power')
    ctrl.syncToolAutoSize()
    const cancelSpy = vi.spyOn(ctrl.win, 'cancelHeightAnimation')
    ctrl.tools.setActiveTool(null)
    expect(cancelSpy).toHaveBeenCalled()
  })

  it('does not auto-size once the user has dragged the window', () => {
    const { ctrl, measureSpy } = setup()
    ctrl.openTool('com.nuxy.power')
    ctrl.refs.hasDragged = true
    ctrl.syncToolAutoSize()
    expect(measureSpy).not.toHaveBeenCalled()
  })
})

describe('ShellController home auto width', () => {
  const cfg = {
    windowWidth: 800,
    windowMaxHeight: 600,
    windowPosition: '1/2, 1/2',
    opacity: 1,
    theme: 'dark',
    zoom: '100%',
    font: 'system',
    holdMs: 'long' as const,
  }

  beforeEach(() => {
    window.innerWidth = 1920
    window.innerHeight = 1080
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0)
      return 0
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function setup(natural = { width: 520, height: 300 }) {
    const container = { offsetHeight: 300, offsetWidth: 800 } as HTMLElement
    const ctrl = new ShellController(() => {})
    ctrl.refs.container = container
    ctrl.refs.cfg = cfg
    ctrl.store.setState({ settings: cfg })
    ctrl.tools.setTools([
      {
        id: 'com.nuxy.notes',
        manifest: { id: 'com.nuxy.notes', name: 'Notes', version: '1.0.0', type: 'tool' },
      },
    ] as never[])
    vi.spyOn(ctrl, 'ensureShellFocus').mockImplementation(() => {})
    const widthSpy = vi.spyOn(ctrl.win, 'animateToWidth')
    const posSpy = vi.spyOn(ctrl.win, 'animatePosition')
    const measureSpy = vi.spyOn(ctrl, 'measureHomeNaturalSize').mockReturnValue(natural)
    return { ctrl, container, widthSpy, posSpy, measureSpy }
  }

  it('fits the main screen width to its content and recenters on it', () => {
    const { ctrl, widthSpy, posSpy } = setup()
    ctrl.syncHomeAutoSize()
    expect(ctrl.win.toolSize).toEqual({ width: 520, height: null })
    expect(widthSpy).toHaveBeenLastCalledWith(520, 800)
    expect(posSpy.mock.calls.at(-1)![0].x).toBe(parseCoordinate('1/2', 1920, 520))
  })

  it('a width re-fit keeps the vertical place (pasting an image must not drop the window)', () => {
    const { ctrl, container, measureSpy, posSpy } = setup()
    ctrl.syncHomeAutoSize() // first placement, centered on the 300px main screen
    const placedY = posSpy.mock.calls.at(-1)![0].y
    expect(placedY).toBe(parseCoordinate('1/2', 1080, 300))
    // Paste: the list empties (results not in yet) and the chip widens the omnibar.
    ;(container as any).offsetHeight = 60
    ;(container as any).offsetWidth = 520
    measureSpy.mockReturnValue({ width: 600, height: 60 })
    ctrl.syncHomeAutoSize()
    const pos = posSpy.mock.calls.at(-1)![0]
    expect(pos.x).toBe(parseCoordinate('1/2', 1920, 600))
    expect(pos.y).toBe(placedY)
  })

  it('keeps the fitted width after the width spring ends (not windowWidth)', () => {
    const { ctrl } = setup()
    ctrl.syncHomeAutoSize()
    ctrl.win.cancelWidthAnimation() // spring finished
    const style = ctrl.containerStyle()
    expect(style.width).toBe('520px')
    expect(style.maxWidth).toBe('none')
    // Height stays automatic on the main screen.
    expect(style.height).toBeUndefined()
  })

  it('does not fit the width when the "Fit main screen width" setting is off', () => {
    const { ctrl, widthSpy, measureSpy } = setup()
    ctrl.setHomeSettings({ homeAutoWidth: false })
    ctrl.syncHomeAutoSize()
    expect(measureSpy).not.toHaveBeenCalled()
    expect(widthSpy).not.toHaveBeenCalled()
    expect(ctrl.win.toolSize).toBeNull()
  })

  it('turning the setting off springs a fitted main screen back to windowWidth', () => {
    const { ctrl, container, widthSpy, posSpy } = setup()
    ctrl.syncHomeAutoSize()
    ;(container as any).offsetWidth = 520
    ctrl.setHomeSettings({ homeAutoWidth: false })
    expect(ctrl.win.toolSize).toBeNull()
    expect(widthSpy).toHaveBeenLastCalledWith(800, 520)
    expect(posSpy.mock.calls.at(-1)![0].x).toBe(parseCoordinate('1/2', 1920, 800))
  })

  it('turning the setting back on fits the main screen again', () => {
    const { ctrl, widthSpy } = setup()
    ctrl.setHomeSettings({ homeAutoWidth: false })
    ctrl.setHomeSettings({ homeAutoWidth: true })
    expect(ctrl.win.toolSize).toEqual({ width: 520, height: null })
    expect(widthSpy).toHaveBeenLastCalledWith(520, 800)
  })

  it('reads homeAutoWidth from the Settings update event', () => {
    const { ctrl } = setup()
    ;(ctrl as any)._bindHomeSettings()
    const on = vi.mocked(window.core!.events!.on)
    const listener = on.mock.calls.filter((c) => c[0] === 'extension-settings-updated').at(-1)?.[1]
    listener?.({ extId: 'com.nuxy.shell', values: { homeAutoWidth: false } })
    ctrl.syncHomeAutoSize()
    expect(ctrl.win.toolSize).toBeNull()
  })

  it('never exceeds windowWidth', () => {
    const { ctrl } = setup({ width: 1400, height: 300 })
    ctrl.syncHomeAutoSize()
    expect(ctrl.win.toolSize).toEqual({ width: 800, height: null })
  })

  it('does nothing when the width has not changed', () => {
    const { ctrl, widthSpy } = setup()
    ctrl.syncHomeAutoSize()
    const calls = widthSpy.mock.calls.length
    ctrl.syncHomeAutoSize()
    expect(widthSpy.mock.calls.length).toBe(calls)
  })

  it('leaves the size alone while a tool is open', () => {
    const { ctrl, measureSpy } = setup()
    ctrl.openTool('com.nuxy.notes')
    ctrl.syncHomeAutoSize()
    expect(measureSpy).not.toHaveBeenCalled()
  })

  it('does not auto-size once the user has dragged or resized the window', () => {
    const { ctrl, measureSpy } = setup()
    ctrl.refs.hasDragged = true
    ctrl.syncHomeAutoSize()
    expect(measureSpy).not.toHaveBeenCalled()
  })

  it('opening a regular tool springs width and position together (stays centered)', () => {
    const { ctrl, container, widthSpy, posSpy } = setup()
    ctrl.syncHomeAutoSize()
    ;(container as any).offsetWidth = 520
    widthSpy.mockClear()
    posSpy.mockClear()
    ctrl.openTool('com.nuxy.notes')
    // Same spring for width as for position — not a CSS width transition.
    expect(widthSpy).toHaveBeenCalledWith(800, 520)
    expect(posSpy.mock.calls.at(-1)![0].x).toBe(parseCoordinate('1/2', 1920, 800))
  })

  it('drops the home width when a regular tool opens', () => {
    const { ctrl } = setup()
    ctrl.syncHomeAutoSize()
    ctrl.openTool('com.nuxy.notes')
    expect(ctrl.win.toolSize).toBeNull()
  })
})

describe('ShellController omnibar set control', () => {
  it('controlOmniBar({ type: "set" }) replaces the omnibar query', () => {
    vi.stubGlobal('requestAnimationFrame', () => 0)
    let handler: ((a: unknown) => void) | null = null
    const shell = window.core!.shell as any
    const prev = shell.subscribeOmniBarControl
    shell.subscribeOmniBarControl = (h: (a: unknown) => void) => {
      handler = h
      return () => {}
    }
    try {
      const ctrl = new ShellController(() => {})
      vi.spyOn(ctrl, 'ensureShellFocus').mockImplementation(() => {})
      ;(ctrl as any)._bindOmniBarControl()
      ctrl.tools.setActiveTool('com.nuxy.packages')
      handler!({ type: 'set', value: '@aur mpv' })
      expect(ctrl.state.query).toBe('@aur mpv')
      expect(ctrl.state.savedQuery).toBe('@aur mpv')
    } finally {
      shell.subscribeOmniBarControl = prev
      vi.unstubAllGlobals()
    }
  })
})

describe('ShellController Backspace on empty query in a tool', () => {
  const tool = {
    id: 'com.nuxy.reminders',
    manifest: { id: 'com.nuxy.reminders', name: 'Reminders', version: '1.0.0', type: 'tool' },
  }
  const keyEvent = (repeat = false) =>
    ({
      key: 'Backspace',
      repeat,
      preventDefault: vi.fn(),
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      metaKey: false,
    }) as unknown as KeyboardEvent

  afterEach(() => {
    delete (window.core!.shell as any).getShellActionsGetter
  })

  it('returns to the shell when the tool has no active Backspace action', () => {
    const ctrl = new ShellController(() => {})
    ctrl.tools.setTools([tool] as never[])
    ctrl.tools.setActiveTool('com.nuxy.reminders')
    const spy = vi.spyOn(ctrl, 'returnToShell').mockImplementation(() => {})
    ;(window.core!.shell as any).getShellActionsGetter = () => () => [
      { key: 'Backspace', label: 'x', handler: vi.fn(), activeOn: () => false },
    ]
    ctrl.handleOmniKeyDown(keyEvent())
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('a held Backspace (key repeat) that emptied the query does not leave the tool', () => {
    const ctrl = new ShellController(() => {})
    ctrl.tools.setTools([tool] as never[])
    ctrl.tools.setActiveTool('com.nuxy.reminders')
    const spy = vi.spyOn(ctrl, 'returnToShell').mockImplementation(() => {})
    ctrl.handleOmniKeyDown(keyEvent(true))
    ctrl.handleOmniKeyDown(keyEvent(true))
    expect(spy).not.toHaveBeenCalled()
    // Released and pressed again: now it leaves.
    ctrl.handleOmniKeyDown(keyEvent(false))
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('leaves Backspace to the tool when it has an active Backspace action', () => {
    const ctrl = new ShellController(() => {})
    ctrl.tools.setTools([tool] as never[])
    ctrl.tools.setActiveTool('com.nuxy.reminders')
    const spy = vi.spyOn(ctrl, 'returnToShell').mockImplementation(() => {})
    ;(window.core!.shell as any).getShellActionsGetter = () => () => [
      { key: 'Backspace', label: 'x', handler: vi.fn(), activeOn: () => true },
    ]
    ctrl.handleOmniKeyDown(keyEvent())
    expect(spy).not.toHaveBeenCalled()
  })
})

describe('ShellController openToolFromApi (core.shell.openTool)', () => {
  const pkgTool = {
    id: 'com.nuxy.packages',
    manifest: { id: 'com.nuxy.packages', name: 'Packages', version: '1.0.0', type: 'tool' },
  }

  it('opens a known tool with the query as omnibar text', () => {
    const ctrl = new ShellController(() => {})
    ctrl.tools.setTools([pkgTool] as never[])
    ctrl.openToolFromApi('com.nuxy.packages', 'evolution-data-server python-gobject')
    expect(ctrl.state.activeTool).toBe('com.nuxy.packages')
    expect(ctrl.state.query).toBe('evolution-data-server python-gobject')
  })

  it('ignores unknown tool ids', () => {
    const ctrl = new ShellController(() => {})
    ctrl.tools.setTools([pkgTool] as never[])
    ctrl.openToolFromApi('com.nuxy.nope', 'x')
    expect(ctrl.state.activeTool).toBeNull()
  })

  it('binds itself to core.shell.bindOpenTool on connect', () => {
    let bound: ((id: string, q: string) => void) | null = null
    ;(window.core!.shell as any).bindOpenTool = vi.fn((h) => {
      bound = h
      return () => {}
    })
    const ctrl = new ShellController(() => {})
    const spy = vi.spyOn(ctrl, 'openToolFromApi').mockImplementation(() => {})
    ;(ctrl as any)._bindOpenTool()
    bound!('com.nuxy.packages', 'q')
    expect(spy).toHaveBeenCalledWith('com.nuxy.packages', 'q')
    delete (window.core!.shell as any).bindOpenTool
  })
})

describe('ShellController nested tools (core.shell.openTool from a tool)', () => {
  const mk = (id: string, name: string) => ({
    id,
    manifest: { id, name, version: '1.0.0', type: 'tool' },
  })
  const tools = [mk('com.nuxy.beaver', 'Beaver'), mk('com.nuxy.download-manager', 'Downloads')]

  beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', () => 0)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('shows the opener in the tool path', () => {
    const ctrl = new ShellController(() => {})
    ctrl.tools.setTools(tools as never[])
    ctrl.openTool('com.nuxy.beaver')
    ctrl.openToolFromApi('com.nuxy.download-manager', '')
    expect(ctrl.state.activeTool).toBe('com.nuxy.download-manager')
    expect(ctrl.activeToolPath).toEqual([{ name: 'Beaver' }, { name: 'Downloads' }])
  })

  it('returnToShell goes back to the opener with its query instead of the main screen', () => {
    const ctrl = new ShellController(() => {})
    ctrl.tools.setTools(tools as never[])
    ctrl.openTool('com.nuxy.beaver')
    ctrl.handleQueryChange('Downloads')
    ctrl.openToolFromApi('com.nuxy.download-manager', '')
    ctrl.returnToShell()
    expect(ctrl.state.activeTool).toBe('com.nuxy.beaver')
    expect(ctrl.state.query).toBe('Downloads')
    expect(ctrl.activeToolPath).toEqual([{ name: 'Beaver' }])
    ctrl.returnToShell()
    expect(ctrl.state.activeTool).toBeNull()
  })

  it('an internal deeplink from a tool nests the target (Nyaa → qBittorrent breadcrumb)', () => {
    const ctrl = new ShellController(() => {})
    ctrl.tools.setTools(tools as never[])
    ctrl.openTool('com.nuxy.beaver')
    ctrl.handleQueryChange('re zero')
    ctrl.openToolFromDeeplink('com.nuxy.download-manager', 'add?url=x', 'internal')
    expect(ctrl.activeToolPath).toEqual([{ name: 'Beaver' }, { name: 'Downloads' }])
    expect(ctrl.state.deeplinkPath).toBe('add?url=x')
    ctrl.returnToShell()
    expect(ctrl.state.activeTool).toBe('com.nuxy.beaver')
    expect(ctrl.state.query).toBe('re zero')
  })

  it('an external deeplink still opens the target at the top level', () => {
    const ctrl = new ShellController(() => {})
    ctrl.tools.setTools(tools as never[])
    ctrl.openTool('com.nuxy.beaver')
    ctrl.openToolFromDeeplink('com.nuxy.download-manager', 'add?url=x', 'external')
    expect(ctrl.activeToolPath).toEqual([{ name: 'Downloads' }])
  })

  it("appends the active tool's inner screens from its Escape breadcrumb", () => {
    const ctrl = new ShellController(() => {})
    ctrl.tools.setTools(tools as never[])
    ctrl.openTool('com.nuxy.beaver')
    ctrl.store.setState({
      bridge: { ...ctrl.store.getState().bridge, escapeBreadcrumb: ['Largest Files'] },
    })
    expect(ctrl.activeToolPath).toEqual([
      { name: 'Beaver' },
      { name: 'Largest Files', screen: true },
    ])
  })

  it('opening a tool from the main screen starts a fresh path', () => {
    const ctrl = new ShellController(() => {})
    ctrl.tools.setTools(tools as never[])
    ctrl.openToolFromApi('com.nuxy.download-manager', '')
    expect(ctrl.activeToolPath).toEqual([{ name: 'Downloads' }])
  })
})

describe('ShellController openToolFromDeeplink', () => {
  const tool = {
    id: 'com.nuxy.qbittorrent',
    manifest: { id: 'com.nuxy.qbittorrent', name: 'qB', version: '1.0.0', type: 'tool' },
  }

  it('stores the deeplink path and source for the tool host', () => {
    const ctrl = new ShellController(() => {})
    ctrl.tools.setTools([tool] as never[])
    ctrl.openToolFromDeeplink('com.nuxy.qbittorrent', 'add?url=x', 'external')
    expect(ctrl.state.deeplinkPath).toBe('add?url=x')
    expect(ctrl.state.deeplinkSource).toBe('external')
  })

  it('clears the source when a tool is opened normally', () => {
    const ctrl = new ShellController(() => {})
    ctrl.tools.setTools([tool] as never[])
    ctrl.openToolFromDeeplink('com.nuxy.qbittorrent', 'add?url=x', 'external')
    ctrl.openToolFromApi('com.nuxy.qbittorrent', '')
    expect(ctrl.state.deeplinkPath).toBeNull()
    expect(ctrl.state.deeplinkSource).toBeNull()
  })
})

describe('ShellController provider item routing', () => {
  it('routes execute to the provider id when the item id differs', async () => {
    vi.mocked(window.core!.ipc.invoke).mockResolvedValue({ success: true, data: {} })
    const ctrl = new ShellController(() => {})
    await ctrl.handleItemClick({
      id: 'qs-toggle-wifi',
      providerId: 'com.nuxy.quick-settings',
      title: 'Wi-Fi off',
      execute: { channel: 'qs:apply', payload: { id: 'wifi' } },
    })
    expect(window.core!.ipc.invoke).toHaveBeenLastCalledWith(
      'com.nuxy.quick-settings',
      'qs:apply',
      { id: 'wifi' },
      { callerExtId: 'com.nuxy.shell' }
    )
  })

  const clockTool = {
    id: 'com.nuxy.world-clock',
    manifest: { id: 'com.nuxy.world-clock', name: 'World Clock', version: '1.0.0', type: 'tool' },
  }

  it('openItemTool opens the provider tool with toolQuery', () => {
    const ctrl = new ShellController(() => {})
    ctrl.tools.setTools([clockTool] as never[])
    expect(
      ctrl.openItemTool({
        id: 'tokyo',
        providerId: 'com.nuxy.world-clock',
        title: 'Tokyo',
        toolQuery: 'Tokyo',
      })
    ).toBe(true)
    expect(ctrl.state.activeTool).toBe('com.nuxy.world-clock')
    expect(ctrl.state.query).toBe('Tokyo')
  })

  it('openItemTool prefers item.openTool over the provider id', () => {
    const ctrl = new ShellController(() => {})
    ctrl.tools.setTools([clockTool] as never[])
    ctrl.openItemTool({
      id: 'x',
      providerId: 'com.nuxy.other',
      openTool: 'com.nuxy.world-clock',
      title: 'x',
    })
    expect(ctrl.state.activeTool).toBe('com.nuxy.world-clock')
  })

  it('openItemTool returns false when the provider has no tool', () => {
    const ctrl = new ShellController(() => {})
    ctrl.tools.setTools([clockTool] as never[])
    expect(ctrl.openItemTool({ id: 'x', providerId: 'com.nuxy.calculator-less', title: 'x' })).toBe(
      false
    )
    expect(ctrl.state.activeTool).toBeNull()
  })

  it('Shift+Enter on a provider item opens its tool instead of executing', () => {
    const ctrl = new ShellController(() => {})
    ctrl.tools.setTools([clockTool] as never[])
    ;(ctrl.providers as any)._providerStates = {
      'com.nuxy.world-clock': {
        loading: false,
        type: 'result',
        name: 'World Clock',
        items: [
          { id: 'tokyo', providerId: 'com.nuxy.world-clock', title: 'Tokyo', value: '09:00' },
        ],
      },
    }
    ctrl.store.setState({ savedQuery: 'time tokyo', query: 'time tokyo', selectedIndex: 0 })
    ctrl.providers.recompute(ctrl.tools.tools, 'time tokyo', [], {})
    const clickSpy = vi.spyOn(ctrl, 'handleItemClick').mockResolvedValue(undefined)
    const openSpy = vi.spyOn(ctrl, 'openItemTool')
    const event = {
      key: 'Enter',
      shiftKey: true,
      preventDefault: vi.fn(),
    } as unknown as KeyboardEvent
    ctrl.handleOmniKeyDown(event)
    expect(clickSpy).not.toHaveBeenCalled()
    expect(openSpy).toHaveBeenCalledWith(expect.objectContaining({ id: 'tokyo' }))
    expect(ctrl.state.activeTool).toBe('com.nuxy.world-clock')
  })
})

describe('ShellController Tab on the home screen', () => {
  const tabEvent = (shiftKey = false) =>
    ({ key: 'Tab', shiftKey, preventDefault: vi.fn() }) as unknown as KeyboardEvent

  it('keeps focus in the omnibar (no browser focus traversal)', () => {
    const ctrl = new ShellController(() => {})
    const tab = tabEvent()
    ctrl.handleOmniKeyDown(tab)
    expect(tab.preventDefault).toHaveBeenCalled()
    const shiftTab = tabEvent(true)
    ctrl.handleOmniKeyDown(shiftTab)
    expect(shiftTab.preventDefault).toHaveBeenCalled()
  })

  it('leaves Tab alone while a tool is open', () => {
    const tool = {
      id: 'com.nuxy.calendar',
      manifest: { id: 'com.nuxy.calendar', name: 'Calendar', version: '1.0.0', type: 'tool' },
    }
    const ctrl = new ShellController(() => {})
    ctrl.tools.setTools([tool] as never[])
    ctrl.tools.setActiveTool('com.nuxy.calendar')
    const tab = tabEvent()
    ctrl.handleOmniKeyDown(tab)
    expect(tab.preventDefault).not.toHaveBeenCalled()
  })
})
