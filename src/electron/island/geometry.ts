import type { IslandAnchor, IslandEdge, IslandRect } from './validate.js'

/** Gap between the panel and the open island. */
export const ISLAND_GAP = 6
/** Largest open island (content + frame). */
export const ISLAND_CONTENT = { width: 420, height: 168 }
/** Extra window room so the closed pill can sit on the dot inside the panel. */
export const ISLAND_PANEL_ROOM = 72

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v))
const horizontal = (edge: IslandEdge): boolean => edge === 'top' || edge === 'bottom'

/** Window size: the island plus room to reach back across the panel to the dot. */
export function islandWindowSize(edge: IslandEdge): { width: number; height: number } {
  return horizontal(edge)
    ? { width: ISLAND_CONTENT.width, height: ISLAND_CONTENT.height + ISLAND_PANEL_ROOM }
    : { width: ISLAND_CONTENT.width + ISLAND_PANEL_ROOM, height: ISLAND_CONTENT.height }
}

export interface IslandLayout {
  edge: IslandEdge
  /** Window bounds (stage coordinates). */
  bounds: IslandRect
  /** The panel dot, relative to the window: where the closed pill sits. */
  dot: IslandRect
  /**
   * Panel boundary along the growth axis, relative to the window (y for
   * top/bottom panels, x for left/right). The open island sits `ISLAND_GAP`
   * beyond it.
   */
  panelEdge: number
}

/**
 * Places the island window so its panel-side edge touches the dot's far side:
 * the pill can start exactly on the dot and slide out over the panel. The
 * cross axis is centered on the dot and clamped to the monitor. Mirrored by
 * `islandPosition` in the GNOME extension's placement.js (Wayland).
 */
export function islandLayout(anchor: IslandAnchor): IslandLayout {
  const { monitor: m, edge } = anchor
  const size = islandWindowSize(edge)
  const cx = anchor.x + anchor.width / 2
  const cy = anchor.y + anchor.height / 2
  let x: number
  let y: number
  switch (edge) {
    case 'bottom':
      x = cx - size.width / 2
      y = anchor.y + anchor.height - size.height
      break
    case 'top':
      x = cx - size.width / 2
      y = anchor.y
      break
    case 'left':
      x = anchor.x
      y = cy - size.height / 2
      break
    case 'right':
      x = anchor.x + anchor.width - size.width
      y = cy - size.height / 2
      break
  }
  x = Math.round(clamp(x, m.x, m.x + m.width - size.width))
  y = Math.round(clamp(y, m.y, m.y + m.height - size.height))

  const panel = anchor.panel ?? anchor
  let panelEdge: number
  switch (edge) {
    case 'bottom':
      panelEdge = panel.y - y
      break
    case 'top':
      panelEdge = panel.y + panel.height - y
      break
    case 'left':
      panelEdge = panel.x + panel.width - x
      break
    case 'right':
      panelEdge = panel.x - x
      break
  }

  return {
    edge,
    bounds: { x, y, ...size },
    dot: {
      x: Math.round(anchor.x - x),
      y: Math.round(anchor.y - y),
      width: anchor.width,
      height: anchor.height,
    },
    panelEdge: Math.round(panelEdge),
  }
}

/** Window-relative geometry for the island page. */
export interface IslandPageLayout {
  dot: IslandRect
  panelEdge: number
  width: number
  height: number
  /**
   * The compositor has reported where the window landed. Until then the window
   * may still sit where it was first mapped (e.g. centered by mutter), so the
   * page keeps the pill hidden instead of drawing it in the wrong place.
   */
  placed: boolean
}

/**
 * Page layout relative to the window. `actual` is where the compositor really
 * put the window (reported by the GNOME extension); when known it wins over
 * the computed bounds, so the pill lands on the dot even if placement differs
 * (fractional scaling, compositor constraints, an older extension).
 */
export function pageLayout(anchor: IslandAnchor, actual: IslandRect | null): IslandPageLayout {
  const computed = islandLayout(anchor)
  if (!actual) {
    const { dot, panelEdge, bounds } = computed
    return { dot, panelEdge, width: bounds.width, height: bounds.height, placed: false }
  }
  const dx = actual.x - computed.bounds.x
  const dy = actual.y - computed.bounds.y
  const vertical = anchor.edge === 'top' || anchor.edge === 'bottom'
  return {
    dot: { ...computed.dot, x: computed.dot.x - dx, y: computed.dot.y - dy },
    panelEdge: computed.panelEdge - (vertical ? dy : dx),
    width: actual.width,
    height: actual.height,
    placed: true,
  }
}
