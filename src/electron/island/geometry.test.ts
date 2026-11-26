import { describe, it, expect } from 'vitest'
import { islandLayout, islandWindowSize, pageLayout, ISLAND_PANEL_ROOM } from './geometry.js'
import type { IslandAnchor } from './validate.js'

const monitor = { x: 0, y: 0, width: 1920, height: 1080 }
const H = islandWindowSize('bottom').height
const W = islandWindowSize('left').width

describe('islandWindowSize', () => {
  it('reserves room to cross the panel along the growth axis', () => {
    expect(islandWindowSize('bottom').height).toBe(
      islandWindowSize('left').height + ISLAND_PANEL_ROOM
    )
    expect(islandWindowSize('left').width).toBe(
      islandWindowSize('bottom').width + ISLAND_PANEL_ROOM
    )
  })
})

describe('islandLayout', () => {
  // Bottom panel 1043..1080; dot centered in it.
  const bottom: IslandAnchor = {
    x: 956,
    y: 1058,
    width: 8,
    height: 8,
    edge: 'bottom',
    monitor,
    panel: { x: 0, y: 1043, width: 1920, height: 37 },
  }

  it('bottom panel: window ends at the dot, dot and panel edge are window-relative', () => {
    const l = islandLayout(bottom)
    expect(l.bounds).toEqual({ x: 750, y: 1066 - H, width: 420, height: H })
    expect(l.dot).toEqual({ x: 206, y: H - 8, width: 8, height: 8 })
    expect(l.panelEdge).toBe(1043 - (1066 - H))
    expect(l.edge).toBe('bottom')
  })

  it('bottom-left corner: window clamps to the monitor, the dot offset follows', () => {
    const l = islandLayout({ ...bottom, x: 20 })
    expect(l.bounds.x).toBe(0)
    expect(l.dot.x).toBe(20)
  })

  it('top panel: window starts at the dot', () => {
    const l = islandLayout({
      ...bottom,
      y: 12,
      edge: 'top',
      panel: { x: 0, y: 0, width: 1920, height: 32 },
    })
    expect(l.bounds.y).toBe(12)
    expect(l.dot.y).toBe(0)
    expect(l.panelEdge).toBe(32 - 12)
  })

  it('left / right panels', () => {
    const left = islandLayout({
      x: 14,
      y: 536,
      width: 8,
      height: 8,
      edge: 'left',
      monitor,
      panel: { x: 0, y: 0, width: 36, height: 1080 },
    })
    expect(left.bounds.x).toBe(14)
    expect(left.dot.x).toBe(0)
    expect(left.panelEdge).toBe(36 - 14)
    const right = islandLayout({
      x: 1898,
      y: 536,
      width: 8,
      height: 8,
      edge: 'right',
      monitor,
      panel: { x: 1884, y: 0, width: 36, height: 1080 },
    })
    expect(right.bounds.x).toBe(1906 - W)
    expect(right.panelEdge).toBe(1884 - (1906 - W))
  })

  it('without a panel rect the dot itself is the edge', () => {
    const l = islandLayout({ ...bottom, panel: undefined })
    expect(l.panelEdge).toBe(l.dot.y)
  })
})

describe('pageLayout', () => {
  const anchor: IslandAnchor = {
    x: 40,
    y: 1058,
    width: 8,
    height: 8,
    edge: 'bottom',
    monitor,
    panel: { x: 0, y: 1043, width: 1920, height: 37 },
  }

  it('uses the computed bounds when the real window position is unknown (not placed yet)', () => {
    const l = islandLayout(anchor)
    expect(pageLayout(anchor, null)).toEqual({
      dot: l.dot,
      panelEdge: l.panelEdge,
      width: l.bounds.width,
      height: l.bounds.height,
      placed: false,
    })
  })

  it('re-derives the dot and panel edge from where the compositor actually put the window', () => {
    const actual = { x: 0, y: 780, width: 420, height: 240 }
    expect(pageLayout(anchor, actual)).toEqual({
      dot: { x: 40, y: 278, width: 8, height: 8 },
      panelEdge: 1043 - 780,
      width: 420,
      height: 240,
      placed: true,
    })
  })
})
