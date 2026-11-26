// Pure geometry helpers (no gi:// imports) so they can be unit-tested with vitest.
// islandPosition mirrors islandLayout().bounds in src/electron/island/geometry.ts
// (tests/placement.test.js checks they agree).

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))

/**
 * The panel's monitor edge, which the island grows away from. With the panel
 * rect it comes from the panel's shape (wide = top/bottom, tall = left/right);
 * otherwise from the monitor edge nearest to the dot, which is ambiguous in a
 * corner. Keep in sync with panelEdgeOf in src/electron/island/validate.ts.
 */
export function edgeOf(rect, monitor, panel) {
  if (panel && panel.width > 0 && panel.height > 0) {
    if (panel.width >= panel.height)
      return panel.y + panel.height / 2 < monitor.y + monitor.height / 2 ? 'top' : 'bottom'
    return panel.x + panel.width / 2 < monitor.x + monitor.width / 2 ? 'left' : 'right'
  }
  const cx = rect.x + rect.width / 2
  const cy = rect.y + rect.height / 2
  const distances = [
    ['top', cy - monitor.y],
    ['bottom', monitor.y + monitor.height - cy],
    ['left', cx - monitor.x],
    ['right', monitor.x + monitor.width - cx],
  ]
  distances.sort((a, b) => a[1] - b[1])
  return distances[0][0]
}

/**
 * Top-left of the island window: its panel-side edge touches the dot's far side
 * (so the pill can start on the dot), the cross axis is centered on the dot,
 * everything clamped to the monitor.
 */
export function islandPosition(anchor, size) {
  const m = anchor.monitor
  const cx = anchor.x + anchor.width / 2
  const cy = anchor.y + anchor.height / 2
  let x, y
  switch (anchor.edge) {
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
    case 'bottom':
    default:
      x = cx - size.width / 2
      y = anchor.y + anchor.height - size.height
      break
  }
  return {
    x: Math.round(clamp(x, m.x, m.x + m.width - size.width)),
    y: Math.round(clamp(y, m.y, m.y + m.height - size.height)),
  }
}

/** True when the window frame already sits exactly at `pos` (an `islandPosition` result). */
export function atPosition(frame, pos) {
  return frame.x === pos.x && frame.y === pos.y
}
