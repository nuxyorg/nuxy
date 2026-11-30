import { vi, describe, it, expect } from 'vitest'
import { setPublicBroadcasts } from './broadcast-on.js'

// Step 1: use vi.hoisted to create mock fns before vi.mock factories run
const { mockExposeInMainWorld, mockInvoke, mockSend, mockOn, mockOff } = vi.hoisted(() => ({
  mockExposeInMainWorld: vi.fn(),
  mockInvoke: vi.fn().mockResolvedValue({ success: true, data: [] }),
  mockSend: vi.fn(),
  mockOn: vi.fn(),
  mockOff: vi.fn(),
}))

// Step 2: mock electron using hoisted fns
vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: mockExposeInMainWorld },
  ipcRenderer: {
    invoke: mockInvoke,
    send: mockSend,
    on: mockOn,
    off: mockOff,
  },
}))

// Step 3: import preload — side effects run with our mocked electron
import '../bootstrap/preload.js'

// Helper: extract the 'core' object that was exposed
function getExposedCore(): Record<string, any> {
  const coreCall = mockExposeInMainWorld.mock.calls.find((c: any[]) => c[0] === 'core')
  if (!coreCall) throw new Error('contextBridge.exposeInMainWorld was not called with "core"')
  return coreCall[1]
}

// ── A. contextBridge API shape ───────────────────────────────────────────────

describe('contextBridge.exposeInMainWorld', () => {
  it('exposes "core" as the first arg', () => {
    const call = mockExposeInMainWorld.mock.calls.find((c: any[]) => c[0] === 'core')
    expect(call).toBeDefined()
    expect(call![0]).toBe('core')
  })

  it('exposed object has ipc, window, icons, themes, tools, composition, shell, events, deeplink keys', () => {
    const core = getExposedCore()
    expect(core).toHaveProperty('ipc')
    expect(core).toHaveProperty('window')
    expect(core).toHaveProperty('icons')
    expect(core).toHaveProperty('themes')
    expect(core).toHaveProperty('tools')
    expect(core).toHaveProperty('composition')
    expect(core).toHaveProperty('shell')
    expect(core).toHaveProperty('events')
    expect(core).toHaveProperty('deeplink')
  })

  it('window object has all 9 methods: ready, resize, hide, esc, center, dragStart, dragMove, dragEnd, onShow', () => {
    const { window } = getExposedCore()
    for (const method of [
      'ready',
      'resize',
      'hide',
      'esc',
      'center',
      'dragStart',
      'dragMove',
      'dragEnd',
      'onShow',
    ]) {
      expect(typeof window[method]).toBe('function')
    }
  })

  it('icons object has get and listPacks methods', () => {
    const { icons } = getExposedCore()
    expect(typeof icons.get).toBe('function')
    expect(typeof icons.listPacks).toBe('function')
  })

  it('themes object has list method', () => {
    const { themes } = getExposedCore()
    expect(typeof themes.list).toBe('function')
  })
})

// ── B. IPC routing ───────────────────────────────────────────────────────────
// Note: we do NOT call mockClear() inside these tests so that the bootstrap
// invoke call (getPreloads) remains in mock.calls for section C assertions.

describe('nuxyIsland bridge', () => {
  it('exposes the island page bridge as "nuxyIsland"', () => {
    const call = mockExposeInMainWorld.mock.calls.find((c: any[]) => c[0] === 'nuxyIsland')
    expect(call).toBeDefined()
    expect(Object.keys(call![1]).sort()).toEqual([
      'closed',
      'dismiss',
      'interact',
      'onState',
      'ready',
    ])
  })
})

describe('core.ipc.invoke', () => {
  it('calls ipcRenderer.invoke("ext:invoke", extId, channel, payload)', () => {
    const { ipc } = getExposedCore()
    ipc.invoke('com.nuxy.calc', 'eval', { expr: '1+1' })
    expect(mockInvoke).toHaveBeenCalledWith('ext:invoke', 'com.nuxy.calc', 'eval', { expr: '1+1' })
  })

  it('forwards options.callerExtId as a 5th argument when provided', () => {
    const { ipc } = getExposedCore()
    ipc.invoke('com.nuxy.qbittorrent', 'getStatus', {}, { callerExtId: 'com.nuxy.nyaa' })
    expect(mockInvoke).toHaveBeenCalledWith(
      'ext:invoke',
      'com.nuxy.qbittorrent',
      'getStatus',
      {},
      {
        callerExtId: 'com.nuxy.nyaa',
      }
    )
  })
})

describe('core.ipc.on broadcast subscriptions', () => {
  function emitBroadcast(extId: string, channel: string, data: unknown): void {
    const listener = mockOn.mock.calls.find((c: unknown[]) => c[0] === 'ext:broadcast')?.[1] as
      | ((...args: unknown[]) => void)
      | undefined
    if (!listener) throw new Error('preload did not subscribe to ext:broadcast')
    listener({}, extId, channel, data)
  }

  it('exposes ipc.on as a function', () => {
    const { ipc } = getExposedCore()
    expect(typeof ipc.on).toBe('function')
  })

  it('delivers matching extId+channel broadcasts to the handler', () => {
    const { ipc } = getExposedCore()
    const handler = vi.fn()
    ipc.on('com.nuxy.home-assistant', 'entities', handler)
    emitBroadcast('com.nuxy.home-assistant', 'entities', { ids: ['light.a'] })
    expect(handler).toHaveBeenCalledWith({ ids: ['light.a'] })
  })

  it('filters out broadcasts for a different extId or channel', () => {
    const { ipc } = getExposedCore()
    const handler = vi.fn()
    ipc.on('com.nuxy.home-assistant', 'entities', handler)
    emitBroadcast('com.evil.spoof', 'entities', { ids: ['x'] })
    emitBroadcast('com.nuxy.home-assistant', 'other', { ids: ['x'] })
    expect(handler).not.toHaveBeenCalled()
  })

  it('unsubscribe stops further delivery', () => {
    const { ipc } = getExposedCore()
    const handler = vi.fn()
    const off = ipc.on('com.nuxy.home-assistant', 'entities', handler)
    off()
    emitBroadcast('com.nuxy.home-assistant', 'entities', { ids: ['light.a'] })
    expect(handler).not.toHaveBeenCalled()
  })

  it('allows a foreign subscriber on a public broadcast channel', () => {
    setPublicBroadcasts({ 'com.nuxy.home-assistant': ['media.state'] })
    const { ipc } = getExposedCore()
    const handler = vi.fn()
    const off = ipc.on('com.nuxy.home-assistant', 'media.state', handler, {
      subscriberExtId: 'com.nuxy.lyra',
    })
    expect(typeof off).toBe('function')
    emitBroadcast('com.nuxy.home-assistant', 'media.state', { playing: true })
    expect(handler).toHaveBeenCalledWith({ playing: true })
  })

  it('refuses a foreign subscriber on a non-public channel', () => {
    setPublicBroadcasts({ 'com.nuxy.home-assistant': ['media.state'] })
    const { ipc } = getExposedCore()
    const handler = vi.fn()
    const off = ipc.on('com.nuxy.home-assistant', 'entities', handler, {
      subscriberExtId: 'com.nuxy.lyra',
    })
    expect(typeof off).toBe('function')
    emitBroadcast('com.nuxy.home-assistant', 'entities', { ids: ['light.a'] })
    expect(handler).not.toHaveBeenCalled()
  })

  it('allows the source extension to subscribe to its own non-public channels', () => {
    setPublicBroadcasts({ 'com.nuxy.home-assistant': ['media.state'] })
    const { ipc } = getExposedCore()
    const handler = vi.fn()
    ipc.on('com.nuxy.home-assistant', 'entities', handler, {
      subscriberExtId: 'com.nuxy.home-assistant',
    })
    emitBroadcast('com.nuxy.home-assistant', 'entities', { ids: ['light.a'] })
    expect(handler).toHaveBeenCalledWith({ ids: ['light.a'] })
  })
})

describe('core.window.*', () => {
  it('ready() → ipcRenderer.send("window:ready")', () => {
    const { window } = getExposedCore()
    window.ready()
    expect(mockSend).toHaveBeenCalledWith('window:ready')
  })

  it('resize(w, h) → ipcRenderer.send("window:resize", w, h)', () => {
    const { window } = getExposedCore()
    window.resize(800, 600)
    expect(mockSend).toHaveBeenCalledWith('window:resize', 800, 600)
  })

  it('hide() → ipcRenderer.send("window:hide")', () => {
    const { window } = getExposedCore()
    window.hide()
    expect(mockSend).toHaveBeenCalledWith('window:hide')
  })

  it('esc() → ipcRenderer.send("window:esc")', () => {
    const { window } = getExposedCore()
    window.esc()
    expect(mockSend).toHaveBeenCalledWith('window:esc')
  })

  it('center() → ipcRenderer.send("window:center")', () => {
    const { window } = getExposedCore()
    window.center()
    expect(mockSend).toHaveBeenCalledWith('window:center')
  })

  it('dragStart() → ipcRenderer.send("window:drag-start")', () => {
    const { window } = getExposedCore()
    window.dragStart()
    expect(mockSend).toHaveBeenCalledWith('window:drag-start')
  })

  it('dragMove() → ipcRenderer.send("window:drag-move")', () => {
    const { window } = getExposedCore()
    window.dragMove()
    expect(mockSend).toHaveBeenCalledWith('window:drag-move')
  })

  it('dragEnd() → ipcRenderer.send("window:drag-end")', () => {
    const { window } = getExposedCore()
    window.dragEnd()
    expect(mockSend).toHaveBeenCalledWith('window:drag-end')
  })

  it('setBlurSuppressed(true) → ipcRenderer.send("window:set-blur-suppressed", {...})', () => {
    const { window } = getExposedCore()
    window.setBlurSuppressed(true)
    expect(mockSend).toHaveBeenCalledWith('window:set-blur-suppressed', {
      suppressed: true,
      source: 'tool',
    })
  })
})

describe('core.window.onShow', () => {
  it('registers a listener with ipcRenderer.on("window:show", ...)', () => {
    const { window } = getExposedCore()
    const callsBefore = mockOn.mock.calls.length
    const cb = vi.fn()
    window.onShow(cb)
    const newCalls = mockOn.mock.calls.slice(callsBefore)
    expect(newCalls.length).toBe(1)
    expect(newCalls[0][0]).toBe('window:show')
    expect(typeof newCalls[0][1]).toBe('function')
  })

  it('returns a cleanup function that calls ipcRenderer.off', () => {
    const { window } = getExposedCore()
    const onCallsBefore = mockOn.mock.calls.length
    const cb = vi.fn()
    const cleanup = window.onShow(cb)
    // Capture the exact listener that was registered by this call
    const registeredListener = mockOn.mock.calls[onCallsBefore][1]
    cleanup()
    expect(mockOff).toHaveBeenCalledWith('window:show', registeredListener)
  })
})

describe('core.icons', () => {
  it('get(name, pack) → ipcRenderer.invoke("ext:invoke", "kernel", "getIcon", { name, pack })', () => {
    const { icons } = getExposedCore()
    icons.get('arrow-right', 'heroicons')
    expect(mockInvoke).toHaveBeenCalledWith('ext:invoke', 'kernel', 'getIcon', {
      name: 'arrow-right',
      pack: 'heroicons',
    })
  })

  it('listPacks() → ipcRenderer.invoke("ext:invoke", "kernel", "listIconPacks", {})', () => {
    const { icons } = getExposedCore()
    icons.listPacks()
    expect(mockInvoke).toHaveBeenCalledWith('ext:invoke', 'kernel', 'listIconPacks', {})
  })
})

describe('core.themes', () => {
  it('list() → ipcRenderer.invoke("ext:invoke", "kernel", "listThemes", {})', () => {
    const { themes } = getExposedCore()
    themes.list()
    expect(mockInvoke).toHaveBeenCalledWith('ext:invoke', 'kernel', 'listThemes', {})
  })
})

describe('core.tools', () => {
  it('resolveElementTag(extId) → kernel getToolElementTag', async () => {
    mockInvoke.mockResolvedValueOnce({ success: true, data: 'nuxy-tool-color' })
    const { tools } = getExposedCore()
    const tag = await tools.resolveElementTag('com.nuxy.color')
    expect(mockInvoke).toHaveBeenCalledWith('ext:invoke', 'kernel', 'getToolElementTag', {
      extId: 'com.nuxy.color',
    })
    expect(tag).toBe('nuxy-tool-color')
  })

  it('resolveElementTag returns null when kernel call fails', async () => {
    mockInvoke.mockResolvedValueOnce({ success: false })
    const { tools } = getExposedCore()
    const tag = await tools.resolveElementTag('com.nuxy.missing')
    expect(tag).toBeNull()
  })
})

describe('core.composition', () => {
  it('declareSlots and setState notify listeners', () => {
    const { composition } = getExposedCore()
    const handler = vi.fn()
    composition.declareSlots([{ name: 'background-layer' }])
    const off = composition.onStateChange('background-layer', handler)
    composition.setState('background-layer', { active: true })
    expect(handler).toHaveBeenCalledWith({ active: true })
    off()
  })
})

describe('core.shell', () => {
  it('registerShellActions updates snapshot', () => {
    const { shell } = getExposedCore()
    shell.registerShellActions(() => [{ key: 'Enter', label: 'Go', handler: () => {} }])
    expect(shell.getSnapshot().keyActionHints).toHaveLength(0)
    shell.registerShellActions(() => [{ key: 'Enter', label: 'Go', hint: '↵', handler: () => {} }])
    expect(shell.getSnapshot().keyActionHints).toHaveLength(1)
  })
})

describe('core.events', () => {
  it('emit notifies subscribers', () => {
    const { events } = getExposedCore()
    const handler = vi.fn()
    const off = events.on('shell-reset', handler)
    events.emit('shell-reset')
    expect(handler).toHaveBeenCalled()
    off()
  })
})

describe('core.deeplink.onOpen', () => {
  it('registers a listener with ipcRenderer.on("deeplink:open", ...)', () => {
    const { deeplink } = getExposedCore()
    const callsBefore = mockOn.mock.calls.length
    const cb = vi.fn()
    deeplink.onOpen(cb)
    const newCalls = mockOn.mock.calls.slice(callsBefore)
    expect(newCalls.length).toBe(1)
    expect(newCalls[0][0]).toBe('deeplink:open')
    expect(typeof newCalls[0][1]).toBe('function')
  })

  it('invokes the callback with the payload when the IPC event fires', () => {
    const { deeplink } = getExposedCore()
    const onCallsBefore = mockOn.mock.calls.length
    const cb = vi.fn()
    deeplink.onOpen(cb)
    const registeredListener = mockOn.mock.calls[onCallsBefore][1]
    const payload = { extensionId: 'com.nuxy.settings', path: 'extension/nyaa', query: {} }
    registeredListener({}, payload)
    expect(cb).toHaveBeenCalledWith(payload)
  })

  it('returns a cleanup function that calls ipcRenderer.off', () => {
    const { deeplink } = getExposedCore()
    const onCallsBefore = mockOn.mock.calls.length
    const cb = vi.fn()
    const cleanup = deeplink.onOpen(cb)
    const registeredListener = mockOn.mock.calls[onCallsBefore][1]
    cleanup()
    expect(mockOff).toHaveBeenCalledWith('deeplink:open', registeredListener)
  })
})

describe('core.deeplink.dispatch', () => {
  it('invokes ipcRenderer.invoke("deeplink:dispatch", url) and returns its result', async () => {
    const { deeplink } = getExposedCore()
    mockInvoke.mockResolvedValueOnce({ ok: true })
    const result = await deeplink.dispatch('nuxy://settings/extension/com.nuxy.nyaa')
    expect(mockInvoke).toHaveBeenCalledWith(
      'deeplink:dispatch',
      'nuxy://settings/extension/com.nuxy.nyaa'
    )
    expect(result).toEqual({ ok: true })
  })
})

// ── C. Preload bootstrap sequence ────────────────────────────────────────────

describe('preload bootstrap', () => {
  it('calls ipcRenderer.invoke with "ext:invoke", "kernel", "getPreloads", {} on module load', () => {
    // mock.calls accumulates across all tests (no mockClear used above),
    // so the original bootstrap call is still present in the history.
    expect(mockInvoke).toHaveBeenCalledWith('ext:invoke', 'kernel', 'getPreloads', {})
  })

  it('sends "window:preloads-loaded" after getPreloads resolves (even when data is empty)', async () => {
    await vi.waitFor(() => {
      expect(mockSend).toHaveBeenCalledWith('window:preloads-loaded')
    })
  })
})
