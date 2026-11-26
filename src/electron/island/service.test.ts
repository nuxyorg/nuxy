import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const h = vi.hoisted(() => ({
  renders: [] as any[],
  interact: null as
    | null
    | ((p: { id: string; action?: string; scroll?: 1 | -1; dismiss?: true }) => void),
  workers: new Map<string, { postMessage: ReturnType<typeof import('vitest').vi.fn> }>(),
  exitListeners: new Set<(extId: string, code: number) => void>(),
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
vi.mock('../spawn/active-workers.js', () => ({
  activeWorkers: h.workers,
  workerExitListeners: h.exitListeners,
}))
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
  setIslandLive,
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

  it('passes animations config to the island page', () => {
    handleIslandSocketCommand(anchorCmd)
    showIsland('ext.a', { title: 'Tea' })
    expect(lastView().animations).toBe('full')
  })

  it('the real window rect reported by the anchor re-anchors the page layout', () => {
    handleIslandSocketCommand(anchorCmd)
    showIsland('ext.a', { title: 'Tea' })
    handleIslandSocketCommand('island:window {"x":700,"y":800,"width":420,"height":240}')
    expect(lastView().layout).toMatchObject({ dot: { x: 256, y: 260 }, width: 420, height: 240 })
  })

  it('marks the layout unplaced until the anchor reports where the window landed', () => {
    handleIslandSocketCommand(anchorCmd)
    showIsland('ext.a', { title: 'Tea' })
    expect(lastView().layout.placed).toBe(false)
    handleIslandSocketCommand('island:window {"x":750,"y":840,"width":420,"height":240}')
    expect(lastView().layout.placed).toBe(true)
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

describe('island live activity', () => {
  const live = (text: string, extra: Record<string, unknown> = {}) => ({
    text,
    actions: [],
    openTool: false as boolean | string,
    ...extra,
  })
  const posted = (extId = 'ext.a') =>
    h.workers.get(extId)!.postMessage.mock.calls.map((c: any[]) => c[0].event)
  /** Live activities start folded into the dot; a dot click unfolds them. */
  const unfold = () => handleIslandSocketCommand('island:click')

  it('a new live activity stays folded in the dot instead of popping the island open', () => {
    handleIslandSocketCommand(anchorCmd)
    expect(setIslandLive('ext.a', live('Line one'))).toEqual({ available: true })
    expect(h.renders.filter((r) => r.view)).toHaveLength(0)
    setIslandLive('ext.a', live('Line two'))
    setIslandLive('ext.b', live('Other player'))
    expect(h.renders.filter((r) => r.view)).toHaveLength(0)
    unfold()
    expect(lastView()).toMatchObject({ id: 'live:ext.b', text: 'Other player' })
  })

  it('folds again for the next live activity once every one was cleared', () => {
    handleIslandSocketCommand(anchorCmd)
    setIslandLive('ext.a', live('Song'))
    unfold()
    setIslandLive('ext.a', null)
    h.renders.length = 0
    setIslandLive('ext.a', live('Instagram reel'))
    expect(h.renders.filter((r) => r.view)).toHaveLength(0)
  })

  it('reports unavailable without an anchor, then shows once the anchor connects', () => {
    expect(setIslandLive('ext.a', live('Line one'))).toEqual({ available: false })
    expect(h.renders).toHaveLength(0)
    handleIslandSocketCommand(anchorCmd)
    unfold()
    expect(lastView()).toMatchObject({ id: 'live:ext.a', live: true, text: 'Line one' })
  })

  it('stays on screen (no expiry) and updates in place', () => {
    handleIslandSocketCommand(anchorCmd)
    expect(setIslandLive('ext.a', live('One'))).toEqual({ available: true })
    unfold()
    vi.advanceTimersByTime(120_000)
    expect(lastView()).toMatchObject({ id: 'live:ext.a', text: 'One' })
    const words = [{ text: 'Two', start: 0, end: 500 }]
    const clock = { elapsed: 0, at: 5, rate: 1 }
    setIslandLive('ext.a', live('Two', { words, clock, icon: 'alarm' }))
    expect(lastView()).toMatchObject({ id: 'live:ext.a', text: 'Two', words, clock })
    expect(lastView().icon).toMatch(/^data:image\/svg\+xml/)
  })

  it('passes the media-card header and artwork to the page', () => {
    handleIslandSocketCommand(anchorCmd)
    const artwork = 'data:image/png;base64,iVBORw0KGgo='
    setIslandLive('ext.a', live('', { title: 'Song', subtitle: 'Band', artwork }))
    unfold()
    expect(lastView()).toMatchObject({ text: '', title: 'Song', subtitle: 'Band', artwork })
  })

  it('clearing closes it', () => {
    handleIslandSocketCommand(anchorCmd)
    setIslandLive('ext.a', live('One'))
    unfold()
    setIslandLive('ext.a', null)
    expect(lastView()).toBeNull()
  })

  it('steps aside for a show() activity and comes back after it', () => {
    handleIslandSocketCommand(anchorCmd)
    setIslandLive('ext.a', live('Lyric'))
    unfold()
    showIsland('ext.b', { title: 'Tea', duration: 2000 })
    expect(lastView()).toMatchObject({ title: 'Tea' })
    vi.advanceTimersByTime(2000)
    expect(lastView()).toMatchObject({ id: 'live:ext.a', text: 'Lyric' })
  })

  it('a dot click collapses it into the dot; the next click brings it back', () => {
    handleIslandSocketCommand(anchorCmd)
    setIslandLive('ext.a', live('Lyric'))
    unfold()
    handleIslandSocketCommand('island:click')
    expect(lastView()).toBeNull()
    // Updates while collapsed stay hidden.
    setIslandLive('ext.a', live('Next lyric'))
    expect(lastView()).toBeNull()
    handleIslandSocketCommand('island:click')
    expect(lastView()).toMatchObject({ id: 'live:ext.a', text: 'Next lyric' })
  })

  it('show() activities still appear while it is collapsed', () => {
    handleIslandSocketCommand(anchorCmd)
    setIslandLive('ext.a', live('Lyric'))
    showIsland('ext.b', { title: 'Tea', duration: 2000 })
    expect(lastView()).toMatchObject({ title: 'Tea' })
    vi.advanceTimersByTime(2000)
    expect(lastView()).toBeNull()
  })

  it('with every live activity cleared, a dot click opens the overview again', () => {
    handleIslandSocketCommand(anchorCmd)
    setIslandLive('ext.a', live('Lyric'))
    setIslandLive('ext.a', null)
    handleIslandSocketCommand('island:click')
    expect(lastView()).toMatchObject({ id: 'overview' })
  })

  it('a click elsewhere does not dismiss it', () => {
    handleIslandSocketCommand(anchorCmd)
    setIslandLive('ext.a', live('Lyric'))
    unfold()
    handleIslandSocketCommand('island:dismiss')
    h.interact!({ id: '', dismiss: true })
    expect(lastView()).toMatchObject({ id: 'live:ext.a' })
  })

  it('a click is reported to the owner and only opens the tool when asked', () => {
    handleIslandSocketCommand(anchorCmd)
    setIslandLive('ext.a', live('Lyric'))
    unfold()
    h.interact!({ id: 'live:ext.a' })
    expect(posted()).toEqual([{ id: 'live', clicked: true }])
    expect(h.deeplinks).toEqual([])
    expect(lastView()).toMatchObject({ id: 'live:ext.a' })
    setIslandLive('ext.a', live('Lyric', { openTool: 'now' }))
    h.interact!({ id: 'live:ext.a' })
    expect(h.deeplinks).toEqual(['nuxy://ext.a/now'])
  })

  it('reports declared actions only', () => {
    handleIslandSocketCommand(anchorCmd)
    setIslandLive('ext.a', live('Lyric', { actions: [{ id: 'next', label: 'Next' }] }))
    unfold()
    h.interact!({ id: 'live:ext.a', action: 'next' })
    h.interact!({ id: 'live:ext.a', action: 'nope' })
    expect(posted()).toEqual([{ id: 'live', action: 'next' }])
  })

  it('reports wheel steps over the live activity only', () => {
    handleIslandSocketCommand(anchorCmd)
    setIslandLive('ext.a', live('Lyric', { pager: { index: 0, count: 2 } }))
    unfold()
    expect(lastView()).toMatchObject({ pager: { index: 0, count: 2 } })
    h.interact!({ id: 'live:ext.a', scroll: 1 })
    h.interact!({ id: 'live:ext.a', scroll: -1 })
    expect(posted()).toEqual([
      { id: 'live', scroll: 1 },
      { id: 'live', scroll: -1 },
    ])
    const { id } = showIsland('ext.a', { title: 'Tea' })
    h.interact!({ id, scroll: 1 })
    expect(posted()).toHaveLength(2)
  })

  it('action icons are resolved to data URLs', () => {
    handleIslandSocketCommand(anchorCmd)
    setIslandLive('ext.a', live('L', { actions: [{ id: 'x', label: 'X', icon: 'alarm' }] }))
    unfold()
    expect(lastView().actions[0]).toMatchObject({ id: 'x', label: 'X' })
    expect(lastView().actions[0].icon).toMatch(/^data:image\/svg\+xml/)
  })

  it('the most recently started live activity is shown', () => {
    handleIslandSocketCommand(anchorCmd)
    setIslandLive('ext.a', live('A'))
    setIslandLive('ext.b', live('B'))
    unfold()
    expect(lastView()).toMatchObject({ id: 'live:ext.b' })
    setIslandLive('ext.a', live('A2'))
    expect(lastView()).toMatchObject({ id: 'live:ext.b' })
    setIslandLive('ext.b', null)
    expect(lastView()).toMatchObject({ id: 'live:ext.a', text: 'A2' })
  })

  it('hides while fullscreen', () => {
    handleIslandSocketCommand(anchorCmd)
    setIslandLive('ext.a', live('Lyric'))
    unfold()
    handleIslandSocketCommand('island:fullscreen 1')
    expect(lastView()).toBeNull()
    handleIslandSocketCommand('island:fullscreen 0')
    expect(lastView()).toMatchObject({ id: 'live:ext.a' })
  })

  it('is cleared when the owner worker exits', () => {
    handleIslandSocketCommand(anchorCmd)
    setIslandLive('ext.a', live('Lyric'))
    unfold()
    for (const l of h.exitListeners) l('ext.a', 0)
    expect(lastView()).toBeNull()
  })
})
