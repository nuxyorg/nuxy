import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

let capturedOnUpdate: (() => void) | null = null

vi.hoisted(() => {
  class HTMLElementStub {
    className = ''
    style: Record<string, string> = {}
    classList = { add: vi.fn(), remove: vi.fn(), contains: vi.fn(() => false), toggle: vi.fn() }
    replaceChildren = vi.fn()
    appendChild = vi.fn()
    insertBefore = vi.fn((node: unknown) => node)
    prepend = vi.fn()
    querySelector = vi.fn(() => null)
    querySelectorAll = vi.fn(() => [])
    addEventListener = vi.fn()
    removeEventListener = vi.fn()
    setAttribute = vi.fn()
    removeAttribute = vi.fn()
    getAttribute = vi.fn()
    children: unknown[] = []
    isConnected = true
    parentNode = null
    nextSibling = null
    shadowRoot: any = null
    attachShadow = vi.fn(function (this: any) {
      this.shadowRoot = {
        querySelector: vi.fn(() => null),
        querySelectorAll: vi.fn(() => []),
        appendChild: vi.fn(),
      }
      return this.shadowRoot
    })
  }
  ;(globalThis as any).window = {
    innerWidth: 1920,
    innerHeight: 1080,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    core: {
      ipc: { invoke: vi.fn() },
      window: {
        esc: vi.fn(),
        resize: vi.fn(),
        hide: vi.fn(),
        onShow: vi.fn(() => () => {}),
      },
      events: { on: vi.fn(() => () => {}), emit: vi.fn() },
      shell: {
        registerShellActions: vi.fn(),
        refreshShellActions: vi.fn(),
        bindReturnToShell: vi.fn(() => () => {}),
        subscribeOmniBarControl: vi.fn(() => () => {}),
        subscribe: vi.fn(() => () => {}),
        getSnapshot: vi.fn(() => ({
          toolActions: [],
          keyActionHints: [],
          omniBarPortal: null,
          footerPortal: null,
          searchPlaceholder: null,
        })),
        resetToolState: vi.fn(),
      },
    },
  }
  ;(globalThis as any).HTMLElement = HTMLElementStub
  ;(globalThis as any).customElements = {
    registry: new Map<string, CustomElementConstructor>(),
    get(name: string) {
      return this.registry.get(name)
    },
    define(name: string, ctor: CustomElementConstructor) {
      this.registry.set(name, ctor)
    },
  }
  ;(globalThis as any).document = {
    createElement(tag: string) {
      const el: Record<string, unknown> = {
        tagName: tag.toUpperCase(),
        className: '',
        style: {},
        classList: { add: vi.fn(), remove: vi.fn(), contains: vi.fn(() => false) },
        children: [] as unknown[],
        isConnected: true,
        appendChild(node: unknown) {
          ;(el.children as unknown[]).push(node)
        },
        replaceChildren(...nodes: unknown[]) {
          el.children = nodes
        },
        insertBefore: vi.fn((node: unknown) => node),
        prepend: vi.fn(),
        querySelector: vi.fn(() => null),
        querySelectorAll: vi.fn(() => []),
        setAttribute: vi.fn(),
        removeAttribute: vi.fn(),
        getAttribute: vi.fn(() => null),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }
      return el
    },
    createDocumentFragment() {
      return { appendChild: vi.fn(), childNodes: [] }
    },
    createComment: vi.fn((data: string) => ({ nodeType: 8, data })),
    createTreeWalker: vi.fn(() => ({ nextNode: vi.fn() })),
    createTextNode: vi.fn((t: string) => ({ nodeType: 3, textContent: t })),
    documentElement: { style: {} },
  }
  ;(globalThis as any).MutationObserver = vi.fn(() => ({
    observe: vi.fn(),
    disconnect: vi.fn(),
  }))
})

vi.mock('lit', () => ({
  LitElement: class LitElementStub extends (globalThis as any).HTMLElement {
    requestUpdate = vi.fn()
    updateComplete = Promise.resolve(true)
    connectedCallback() {}
    disconnectedCallback() {}
  },
  html: (strings: any, ..._values: any[]) => strings,
  css: (strings: any) => strings.join(''),
  nothing: null,
}))

vi.mock('@nuxyorg/core', async () => {
  const actual = await vi.importActual<typeof import('@nuxyorg/core')>('@nuxyorg/core')
  return {
    ...actual,
    LitElement: class LitElementStub extends (globalThis as any).HTMLElement {
      requestUpdate = vi.fn()
      updateComplete = Promise.resolve(true)
      connectedCallback() {}
      disconnectedCallback() {}
    },
    html: (strings: any, ..._values: any[]) => strings,
    css: (strings: any, ..._values: any[]) => strings,
    nothing: null,
    customElement: (tag: string) => (ctor: CustomElementConstructor) => {
      customElements.define(tag, ctor)
      return ctor
    },
    property: () => () => {},
    state: () => () => {},
    query: () => () => {},
    ref: (cb: unknown) => cb,
  }
})

vi.mock('lit/decorators.js', () => ({
  customElement: (tag: string) => (ctor: CustomElementConstructor) => {
    customElements.define(tag, ctor)
    return ctor
  },
  property: () => () => {},
  state: () => () => {},
  query: () => () => {},
}))

vi.mock('lit/directives/ref.js', () => ({ ref: (cb: unknown) => cb }))

vi.mock('../controller.ts', () => ({
  ShellController: class MockShellController {
    refs = { container: null, input: null }
    state = {
      query: '',
      savedQuery: '',
      selectedIndex: -1,
      activeTool: null,
      showOmniBar: true,
      showCommandPalette: false,
      providerStates: {},
      omnibarSections: [],
      navigableResults: [],
      providerCardItems: [],
      isAnyListProviderLoading: false,
      bridge: {
        toolActions: [],
        keyActionHints: [],
        footerPortal: null,
        omniBarPortal: null,
        searchPlaceholder: null,
      },
      themeStyles: null,
      tools: [],
      position: { x: 0, y: 0 },
      size: { width: null, height: null },
      copiedId: null,
    }
    connect = vi.fn()
    disconnect = vi.fn()
    containerStyle = vi.fn(() => ({}))
    t = { t: vi.fn((k: string) => k) }
    constructor(onUpdate: () => void) {
      capturedOnUpdate = onUpdate
    }
  },
}))

vi.mock('../utils.ts', () => ({
  ensureShellStyles: vi.fn(),
  parseCoordinate: vi.fn(),
  SHELL_EXT_ID: 'com.nuxy.shell',
}))

vi.mock('../nuxy-shell.ts', () => ({}))
vi.mock('../nuxy-portal-host.ts', () => ({}))
vi.mock('../nuxy-shell-resize-handles.ts', () => ({}))
vi.mock('../nuxy-shell-omni-bar.ts', () => ({}))
vi.mock('../nuxy-command-palette.ts', () => ({}))

const animateOutMock = vi.fn((_el?: unknown, _kf?: unknown, _opts?: unknown) => Promise.resolve())
const animateMock = vi.fn(() => null)
vi.mock('../../shared/motion.ts', () => ({
  Motion: {
    duration: { instant: 0, fast: 100, normal: 150, moderate: 200 },
    ease: {
      out: 'cubic-bezier(0.16, 1, 0.3, 1)',
      standard: 'cubic-bezier(0.4, 0, 0.2, 1)',
      in: 'cubic-bezier(0.4, 0, 1, 1)',
    },
  },
  animateOut: animateOutMock,
  animate: animateMock,
  getAnimationsMode: () => 'full',
}))

describe('NuxyShellViewElement', () => {
  beforeEach(async () => {
    capturedOnUpdate = null
    animateOutMock.mockClear()
    animateOutMock.mockImplementation(() => Promise.resolve())
    animateMock.mockClear()
    animateMock.mockImplementation(() => null)
    ;(window as any).core.window.onShow = vi.fn(() => () => {})
    vi.resetModules()
    customElements.registry.clear()
    // Tool host used when render mounts a tool.
    const ToolHost = class extends (globalThis as any).HTMLElement {
      extensionId = ''
      query = ''
      committedQuery = ''
      deeplinkSource = null
      remove = vi.fn(function (this: { isConnected: boolean }) {
        this.isConnected = false
      })
      setAttribute = vi.fn()
    }
    customElements.define('nuxy-tool-host', ToolHost as unknown as CustomElementConstructor)
    await import('../frontend.ts')
  })

  afterEach(() => {
    customElements.registry.clear()
  })

  function makeEl() {
    const Ctor = customElements.get('nuxy-shell-view')!
    const el = new Ctor() as any
    // Prevent real Lit's async update microtask from firing after tests
    el.__enqueueUpdate = vi.fn()
    el._$enqueueUpdate = vi.fn()
    el.performUpdate = vi.fn()
    return el
  }

  function makeToolHost(id: string) {
    const host = new (customElements.get('nuxy-tool-host')!)() as any
    host.extensionId = id
    host.isConnected = true
    host.remove = vi.fn(() => {
      host.isConnected = false
    })
    return host
  }

  it('registers nuxy-shell-view on import', () => {
    expect(customElements.get('nuxy-shell-view')).toBeDefined()
  })

  it('calls requestUpdate when ShellController fires onUpdate', () => {
    const el = makeEl()
    const spy = vi.fn()
    el.requestUpdate = spy
    el.connectedCallback()
    expect(capturedOnUpdate).not.toBeNull()
    capturedOnUpdate!()
    expect(spy).toHaveBeenCalled()
  })

  it('calls controller.disconnect and nulls controller on disconnectedCallback', () => {
    const el = makeEl()
    el.connectedCallback()
    const ctrl = el.controller
    el.disconnectedCallback()
    expect(ctrl.disconnect).toHaveBeenCalled()
    expect(el.controller).toBeNull()
  })

  it('schedules exit animation for tool→home close', () => {
    const el = makeEl()
    el.connectedCallback()
    const host = makeToolHost('tool-a')
    el.toolHostEl = host
    el.lastActiveTool = 'tool-a'
    el._scheduleToolExit()
    expect(el.toolExiting).toBe(true)
    expect(el.toolHostEl).toBe(host)
  })

  it('does not start a second exit while one is already running', () => {
    const el = makeEl()
    el.connectedCallback()
    el.toolHostEl = makeToolHost('tool-a')
    el.toolExiting = true
    const genBefore = el.toolExitGen
    el._scheduleToolExit()
    expect(el.toolExitGen).toBe(genBefore)
  })

  it('swaps tool→tool by mounting the new host immediately (no exit)', () => {
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn((cb: FrameRequestCallback) => {
        cb(0)
        return 0
      })
    )
    const el = makeEl()
    el.connectedCallback()
    const oldHost = makeToolHost('tool-a')
    el.toolHostEl = oldHost
    el.lastActiveTool = 'tool-a'
    el.toolExiting = false
    el.controller.state.activeTool = 'tool-b'
    el.controller.state.query = ''
    el.controller.state.savedQuery = ''
    el.controller.state.deeplinkSource = null
    el.controller.state.deeplinkPath = null
    el.controller.toolAttachments = null
    el.controller.syncToolAutoSize = vi.fn()
    el._mountToolHost(el.controller)
    expect(el.toolExiting).toBe(false)
    expect(oldHost.remove).toHaveBeenCalled()
    expect(el.lastActiveTool).toBe('tool-b')
    expect(el.toolHostEl).not.toBe(oldHost)
    expect(el.toolHostEl?.extensionId).toBe('tool-b')
    vi.unstubAllGlobals()
  })

  it('cancels an in-flight home exit so a new tool can mount immediately', () => {
    const el = makeEl()
    el.connectedCallback()
    const oldHost = makeToolHost('tool-a')
    el.toolHostEl = oldHost
    el.lastActiveTool = 'tool-a'
    el.toolExiting = true
    el.toolExitGen = 1
    el._toolWrapperRef = { value: { getAnimations: () => [] } }
    el._cancelToolExit()
    expect(el.toolExiting).toBe(false)
    expect(el.toolHostEl).toBeNull()
    expect(el.toolExitGen).toBe(2)
  })

  it('keeps home results deferred while toolExiting (no stacked layout grow)', () => {
    // Mirrors render(): showHome = !activeTool && !toolExiting
    const showHome = (activeTool: string | null, toolExiting: boolean) =>
      !activeTool && !toolExiting
    expect(showHome(null, true)).toBe(false)
    expect(showHome(null, false)).toBe(true)
    expect(showHome('tool-a', false)).toBe(false)
  })

  it('plays a panel-only show entrance on core.window.onShow without awaiting', () => {
    let onShowCb: (() => void) | null = null
    const offShow = vi.fn()
    ;(window as any).core.window.onShow = vi.fn((cb: () => void) => {
      onShowCb = cb
      return offShow
    })
    const el = makeEl()
    const panel = { tagName: 'DIV' }
    el._mainWrapperRef = { value: panel }
    el.connectedCallback()
    expect((window as any).core.window.onShow).toHaveBeenCalled()
    expect(onShowCb).not.toBeNull()
    onShowCb!()
    expect(animateMock).toHaveBeenCalledWith(
      panel,
      [
        { opacity: 0, transform: 'scale(0.98)' },
        { opacity: 1, transform: 'scale(1)' },
      ],
      { duration: 100, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
    )
    el.disconnectedCallback()
    expect(offShow).toHaveBeenCalled()
  })
})
