import { describe, it, expect, vi } from 'vitest'
import { createShellBridge } from './shell-bridge.js'

describe('createShellBridge', () => {
  it('registerShellActions exposes footer hints via snapshot, filtered by hint + activeOn', () => {
    const bridge = createShellBridge()
    const handler = vi.fn()
    bridge.registerShellActions(() => [
      { key: 'Enter', label: 'Run', hint: '↵', handler, activeOn: () => true },
      { key: 'x', label: 'Hidden (inactive)', hint: 'X', handler, activeOn: () => false },
      { key: 'y', label: 'No hint', handler },
    ])
    expect(bridge.getSnapshot().keyActionHints).toHaveLength(1)
    expect(bridge.getSnapshot().keyActionHints[0]?.label).toBe('Run')
  })

  it('registerShellActions exposes menu actions via snapshot, filtered by showInMenu + activeOn', () => {
    const bridge = createShellBridge()
    const portal = { tagName: 'DIV' } as unknown as HTMLElement
    bridge.registerShellActions(() => [
      { id: 'a', label: 'Action A', showInMenu: true, handler: vi.fn() },
      { id: 'b', label: 'Inactive', showInMenu: true, activeOn: () => false, handler: vi.fn() },
      { id: 'c', label: 'Footer only', hint: '↵', handler: vi.fn() },
    ])
    bridge.setOmniBarPortal(portal)
    const snap = bridge.getSnapshot()
    expect(snap.toolActions).toHaveLength(1)
    expect(snap.toolActions[0]?.id).toBe('a')
    expect(snap.omniBarPortal).toBe(portal)
  })

  it('resetToolState clears tool registrations', () => {
    const bridge = createShellBridge()
    bridge.registerShellActions(() => [
      { id: 'a', label: 'Action A', showInMenu: true, hint: '↵', handler: vi.fn() },
    ])
    bridge.setFooterPortal({ tagName: 'DIV' } as unknown as HTMLElement)
    bridge.setSearchPlaceholder('Search in settings')
    bridge.resetToolState()
    const snap = bridge.getSnapshot()
    expect(snap.toolActions).toEqual([])
    expect(snap.keyActionHints).toEqual([])
    expect(snap.footerPortal).toBeNull()
    expect(snap.searchPlaceholder).toBeNull()
  })

  it('resetToolState can keep searchPlaceholder during tool-to-tool switch', () => {
    const bridge = createShellBridge()
    bridge.setSearchPlaceholder('Search through Nyaa')
    bridge.resetToolState({ clearSearchPlaceholder: false })
    expect(bridge.getSnapshot().searchPlaceholder).toBe('Search through Nyaa')
  })

  it('setSearchPlaceholder appears in snapshot and notifies subscribers', () => {
    const bridge = createShellBridge()
    const listener = vi.fn()
    bridge.subscribe(listener)
    bridge.setSearchPlaceholder('Type anything to search in Nyaa')
    expect(bridge.getSnapshot().searchPlaceholder).toBe('Type anything to search in Nyaa')
    expect(listener).toHaveBeenCalled()
    bridge.setSearchPlaceholder(null)
    expect(bridge.getSnapshot().searchPlaceholder).toBeNull()
  })

  it('controlOmniBar notifies subscribers', () => {
    const bridge = createShellBridge()
    const handler = vi.fn()
    bridge.subscribeOmniBarControl(handler)
    bridge.controlOmniBar('hide')
    expect(handler).toHaveBeenCalledWith('hide')
  })

  it('returnToShell invokes bound handler', () => {
    const bridge = createShellBridge()
    const handler = vi.fn()
    bridge.bindReturnToShell(handler)
    bridge.returnToShell()
    expect(handler).toHaveBeenCalledOnce()
  })

  it('openTool forwards tool id and query to the bound handler', () => {
    const bridge = createShellBridge()
    const handler = vi.fn()
    const off = bridge.bindOpenTool(handler)
    bridge.openTool('com.nuxy.packages', 'evolution-data-server')
    expect(handler).toHaveBeenCalledWith('com.nuxy.packages', 'evolution-data-server')
    bridge.openTool('com.nuxy.weather')
    expect(handler).toHaveBeenLastCalledWith('com.nuxy.weather', '')
    off()
    bridge.openTool('com.nuxy.packages')
    expect(handler).toHaveBeenCalledTimes(2)
  })

  it('includes display groups with hints in footer snapshot', () => {
    const bridge = createShellBridge()
    bridge.registerShellActions(() => [
      {
        label: 'Navigate',
        hint: '↑↓',
        children: [
          { key: 'ArrowUp', label: '', handler: vi.fn() },
          { key: 'ArrowDown', label: '', handler: vi.fn() },
        ],
      },
    ])
    const hints = bridge.getSnapshot().keyActionHints
    expect(hints).toHaveLength(1)
    expect(hints[0]?.label).toBe('Navigate')
    expect(hints[0]?.handler).toBeUndefined()
  })

  it('deferred unregisterShellActions does not clear a newer registration', async () => {
    const bridge = createShellBridge()
    const oldHandler = vi.fn()
    const newHandler = vi.fn()

    bridge.registerShellActions(() => [
      { key: 'n', modifiers: ['ctrl'], label: 'Old', hint: '⌃N', handler: oldHandler },
    ])
    bridge.registerShellActions(null)
    bridge.registerShellActions(() => [
      { key: 'n', modifiers: ['ctrl'], label: 'New', hint: '⌃N', handler: newHandler },
    ])

    await new Promise<void>((resolve) => queueMicrotask(() => resolve()))

    expect(bridge.getSnapshot().keyActionHints).toHaveLength(1)
    expect(bridge.getSnapshot().keyActionHints[0]?.label).toBe('New')
  })

  it('exposes the active Escape action breadcrumb, empty when Esc closes the tool', () => {
    const bridge = createShellBridge()
    let inSubView = true
    bridge.registerShellActions(() => [
      {
        key: 'Escape',
        label: '',
        breadcrumb: ['Largest Files'],
        activeOn: () => inSubView,
        handler: vi.fn(),
      },
    ])
    expect(bridge.getSnapshot().escapeBreadcrumb).toEqual(['Largest Files'])
    inSubView = false
    expect(bridge.getSnapshot().escapeBreadcrumb).toEqual([])
    bridge.resetToolState()
    expect(bridge.getSnapshot().escapeBreadcrumb).toEqual([])
  })

  it('setOmniBarLoading shows the omnibar spinner until the tool clears it or changes', () => {
    const bridge = createShellBridge()
    const listener = vi.fn()
    bridge.subscribe(listener)
    expect(bridge.getSnapshot().omniBarLoading).toBe(false)
    bridge.setOmniBarLoading(true)
    expect(bridge.getSnapshot().omniBarLoading).toBe(true)
    expect(listener).toHaveBeenCalled()
    bridge.resetToolState()
    expect(bridge.getSnapshot().omniBarLoading).toBe(false)
  })
})
