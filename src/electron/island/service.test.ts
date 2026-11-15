import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const h = vi.hoisted(() => ({
  renders: [] as any[],
  interact: null as null | ((p: { id: string; action?: string; dismiss?: true }) => void),
  workers: new Map<string, { postMessage: ReturnType<typeof import('vitest').vi.fn> }>(),
  deeplinks: [] as string[],
  deeplinkSources: [] as (string | undefined)[],
}))

vi.mock('electron', () => ({ Notification: class {} }))
vi.mock('./window.js', () => ({
  renderIslandWindow: vi.fn((view: unknown, anchor: unknown, onInteract: any) => {
    h.renders.push({ view, anchor })
    h.interact = onInteract
  }),
  repositionIslandWindow: vi.fn(),
}))
vi.mock('../spawn/active-workers.js', () => ({ activeWorkers: h.workers }))
vi.mock('../deeplink/dispatch.js', () => ({
  handleDeeplinkUrl: vi.fn((url: string, source?: string) => {
    h.deeplinks.push(url)
    h.deeplinkSources.push(source)
    return { ok: true }
  }),
}))
vi.mock('../config/nuxyconfig.js', () => ({
  getConfig: vi.fn(() => ({ theme: 'cursor', font: 'JetBrains Mono' })),
}))
vi.mock('../themes/extension-themes.js', () => ({ getDefaultThemeName: vi.fn(() => 'dark') }))
vi.mock('../themes/install.js', () => ({
  loadTheme: vi.fn((name: string) => ({
    version: 1,
    name,
    colors: { 'shell-frame': '#F9672B', 'bg-base': '#000000' },
    tokens: { 'radius-xl': '0px', 'shell-frame-width': '2px' },
  })),
}))
vi.mock('../sound/play.js', () => ({ playThemeSound: vi.fn() }))
vi.mock('../icons/registry.js', () => ({
  getIcon: vi.fn((name: string) => (name === 'alarm' ? '<svg id="alarm"/>' : null)),
}))

import {
  showIsland,
  dismissIsland,
  setIslandStatus,
  handleIslandSocketCommand,
  resetIslandForTests,
} from './service.js'
import { playThemeSound } from '../sound/play.js'

const anchorCmd = `island:anchor ${JSON.stringify({
  x: 956,
  y: 1060,
  width: 8,
  height: 8,
  edge: 'bottom',
  monitor: { x: 0, y: 0, width: 1920, height: 1080 },
})}`

const lastView = () => h.renders.at(-1)?.view

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(0)
  h.renders.length = 0
  h.deeplinks.length = 0
  h.deeplinkSources.length = 0
  h.workers.clear()
  h.workers.set('ext.a', { postMessage: vi.fn() })
  resetIslandForTests()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('island service', () => {
  it('is unavailable (and shows nothing) until an anchor connects', () => {
    const r = showIsland('ext.a', { title: 'Tea' })
    expect(r.available).toBe(false)
    expect(h.renders).toHaveLength(0)
  })

  it('handles island socket commands and ignores others', () => {
    expect(handleIslandSocketCommand('toggle')).toBe(false)
    expect(handleIslandSocketCommand(anchorCmd)).toBe(true)
    expect(handleIslandSocketCommand('island:nope')).toBe(true)
  })

  it('shows an activity with icon + edge, then closes it after its duration', () => {
    handleIslandSocketCommand(anchorCmd)
    const { id, available } = showIsland('ext.a', { title: 'Tea', icon: 'alarm', duration: 2000 })
    expect(available).toBe(true)
    expect(lastView()).toMatchObject({ id, title: 'Tea', edge: 'bottom' })
    expect(lastView().layout).toMatchObject({ dot: { width: 8, height: 8 }, width: 420 })
    expect(lastView().icon).toMatch(/^data:image\/svg\+xml/)
    vi.advanceTimersByTime(2000)
    expect(lastView()).toBeNull()
  })

  it('passes the active theme (colors + tokens) to the island page', () => {
    handleIslandSocketCommand(anchorCmd)
    showIsland('ext.a', { title: 'Tea' })
    expect(lastView().theme).toEqual({
      'shell-frame': '#F9672B',
      'bg-base': '#000000',
      'radius-xl': '0px',
      'shell-frame-width': '2px',
      'font-sans': "'JetBrains Mono', sans-serif",
    })
  })

  it('the real window rect reported by the anchor re-anchors the page layout', () => {
    handleIslandSocketCommand(anchorCmd)
    showIsland('ext.a', { title: 'Tea' })
    handleIslandSocketCommand('island:window {"x":700,"y":800,"width":420,"height":240}')
    expect(lastView().layout).toMatchObject({ dot: { x: 256, y: 260 }, width: 420, height: 240 })
  })

  it('fullscreen defers activities until it ends', () => {
    handleIslandSocketCommand(anchorCmd)
    handleIslandSocketCommand('island:fullscreen 1')
    showIsland('ext.a', { title: 'Later' })
    expect(lastView() ?? null).toBeNull()
    vi.advanceTimersByTime(60_000)
    handleIslandSocketCommand('island:fullscreen 0')
    expect(lastView()).toMatchObject({ title: 'Later' })
  })

  it('plays an activity sound once, when it actually appears', () => {
    vi.mocked(playThemeSound).mockClear()
    handleIslandSocketCommand(anchorCmd)
    handleIslandSocketCommand('island:fullscreen 1')
    showIsland('ext.a', { title: 'Tea', sound: 'alarm-clock-elapsed' })
    expect(playThemeSound).not.toHaveBeenCalled()
    handleIslandSocketCommand('island:fullscreen 0')
    expect(playThemeSound).toHaveBeenCalledWith('alarm-clock-elapsed', 'ext.a')
    // Re-renders (window rect, other refreshes) do not replay it.
    handleIslandSocketCommand('island:window {"x":700,"y":800,"width":420,"height":240}')
    expect(playThemeSound).toHaveBeenCalledTimes(1)
    showIsland('ext.a', { title: 'Quiet' })
    expect(playThemeSound).toHaveBeenCalledTimes(1)
  })

  it('click on the island reports to the owner, opens the tool and closes', () => {
    handleIslandSocketCommand(anchorCmd)
    const { id } = showIsland('ext.a', { title: 'Tea', tag: 't1', openTool: 'reminder/1' })
    h.interact!({ id })
    expect(h.workers.get('ext.a')!.postMessage).toHaveBeenCalledWith({
      kind: 'event',
      type: 'island:event',
      event: { id, tag: 't1', clicked: true },
    })
    expect(h.deeplinks).toEqual(['nuxy://ext.a/reminder/1'])
    expect(h.deeplinkSources).toEqual(['internal'])
    expect(lastView()).toBeNull()
  })

  it('action buttons report the action without opening the tool', () => {
    handleIslandSocketCommand(anchorCmd)
    const { id } = showIsland('ext.a', { title: 'Tea', actions: [{ id: 'snooze', label: 'Z' }] })
    h.interact!({ id, action: 'snooze' })
    expect(h.workers.get('ext.a')!.postMessage).toHaveBeenCalledWith({
      kind: 'event',
      type: 'island:event',
      event: { id, action: 'snooze' },
    })
    expect(h.deeplinks).toEqual([])
  })

  it('ignores interactions for activities not on screen', () => {
    handleIslandSocketCommand(anchorCmd)
    showIsland('ext.a', { title: 'Tea' })
    h.interact!({ id: 'stale' })
    expect(h.workers.get('ext.a')!.postMessage).not.toHaveBeenCalled()
  })

  it('a click elsewhere (island:dismiss) closes what is open without reporting it', () => {
    handleIslandSocketCommand(anchorCmd)
    showIsland('ext.a', { title: 'Tea' })
    handleIslandSocketCommand('island:dismiss')
    expect(lastView()).toBeNull()
    expect(h.workers.get('ext.a')!.postMessage).not.toHaveBeenCalled()
    handleIslandSocketCommand('island:click')
    expect(lastView()).toMatchObject({ id: 'overview' })
    handleIslandSocketCommand('island:dismiss')
    expect(lastView()).toBeNull()
  })

  it('island:dismiss while idle does nothing (does not open the overview)', () => {
    handleIslandSocketCommand(anchorCmd)
    handleIslandSocketCommand('island:dismiss')
    expect(h.renders).toHaveLength(0)
  })

  it('a click on the transparent area around the island dismisses it', () => {
    handleIslandSocketCommand(anchorCmd)
    const { id } = showIsland('ext.a', { title: 'Tea' })
    h.interact!({ id, dismiss: true })
    expect(lastView()).toBeNull()
    expect(h.workers.get('ext.a')!.postMessage).not.toHaveBeenCalled()
  })

  it('dot click closes what is open', () => {
    handleIslandSocketCommand(anchorCmd)
    showIsland('ext.a', { title: 'Tea' })
    handleIslandSocketCommand('island:click')
    expect(lastView()).toBeNull()
  })

  it('dot click when idle opens the status overview, a second click closes it', () => {
    handleIslandSocketCommand(anchorCmd)
    setIslandStatus('ext.a', { title: 'Next: tea', endsAt: 60_000, icon: 'alarm', openTool: true })
    setIslandStatus('ext.b', { title: 'Other', openTool: true })
    handleIslandSocketCommand('island:click')
    expect(lastView()).toMatchObject({
      id: 'overview',
      edge: 'bottom',
      items: [
        { extId: 'ext.a', title: 'Next: tea', endsAt: 60_000 },
        { extId: 'ext.b', title: 'Other' },
      ],
    })
    expect(lastView().items[0].icon).toMatch(/^data:image\/svg\+xml/)
    handleIslandSocketCommand('island:click')
    expect(lastView()).toBeNull()
  })

  it('the overview is empty (clock) without statuses and closes by itself', () => {
    handleIslandSocketCommand(anchorCmd)
    handleIslandSocketCommand('island:click')
    expect(lastView()).toMatchObject({ id: 'overview', items: [] })
    vi.advanceTimersByTime(8000)
    expect(lastView()).toBeNull()
  })

  it('status changes re-render an open overview; null clears a status', () => {
    handleIslandSocketCommand(anchorCmd)
    setIslandStatus('ext.a', { title: 'A', openTool: true })
    handleIslandSocketCommand('island:click')
    setIslandStatus('ext.a', null)
    expect(lastView()).toMatchObject({ id: 'overview', items: [] })
  })

  it('an activity interrupts the overview', () => {
    handleIslandSocketCommand(anchorCmd)
    handleIslandSocketCommand('island:click')
    showIsland('ext.a', { title: 'Tea' })
    expect(lastView()).toMatchObject({ title: 'Tea' })
  })

  it("clicking an overview row opens that extension's tool", () => {
    handleIslandSocketCommand(anchorCmd)
    setIslandStatus('ext.a', { title: 'A', openTool: 'reminder/1' })
    handleIslandSocketCommand('island:click')
    h.interact!({ id: 'overview', action: 'ext.a' })
    expect(h.deeplinks).toEqual(['nuxy://ext.a/reminder/1'])
    expect(h.deeplinkSources).toEqual(['internal'])
    expect(lastView()).toBeNull()
  })

  it('dismiss is scoped to the owner', () => {
    handleIslandSocketCommand(anchorCmd)
    const { id } = showIsland('ext.a', { title: 'Tea' })
    dismissIsland('ext.b', id)
    expect(lastView()).toMatchObject({ id })
    dismissIsland('ext.a', id)
    expect(lastView()).toBeNull()
  })

  it('bye disconnects the anchor and clears everything', () => {
    handleIslandSocketCommand(anchorCmd)
    showIsland('ext.a', { title: 'Tea' })
    handleIslandSocketCommand('island:bye')
    expect(lastView()).toBeNull()
    expect(showIsland('ext.a', { title: 'x' }).available).toBe(false)
  })
})
