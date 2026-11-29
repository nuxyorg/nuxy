import type { SpatialRect } from './spatial-nav.ts'

/** Space between a control and the ring (none: it hugs the control), and its stroke (px). */
export const RING_GAP = 0
export const RING_WIDTH = 2

/** Minimum square around the gauge value thumb so the ring stays readable. */
export const GAUGE_THUMB_RING_MIN = 22

export interface RingPose {
  x: number
  y: number
  width: number
  height: number
  radius: number
}

export interface FocusTarget {
  rect: SpatialRect
  /** 0 = square corners; half the box size = circle (gauge thumb). */
  radius: number
}

/** Grow `rect` to at least `minSize`×`minSize`, keeping its centre. */
export function minSquare(rect: SpatialRect, minSize: number): SpatialRect {
  const w = rect.right - rect.left
  const h = rect.bottom - rect.top
  const size = Math.max(minSize, w, h)
  const cx = (rect.left + rect.right) / 2
  const cy = (rect.top + rect.bottom) / 2
  const half = size / 2
  return { left: cx - half, top: cy - half, right: cx + half, bottom: cy + half }
}

function clientRect(el: Element): SpatialRect {
  const r = el.getBoundingClientRect()
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
}

/** Optional API on `<nuxy-gauge>` for the value-thumb screen box. */
export interface GaugeThumbHost extends HTMLElement {
  getThumbClientRect(): DOMRect | null
}

function isGaugeThumbHost(el: Element): el is GaugeThumbHost {
  return typeof (el as GaugeThumbHost).getThumbClientRect === 'function'
}

/**
 * Box the sliding focus ring should hug. For the temperature control, that is the
 * gauge's value thumb (the arc point) with a circular ring; round controls (the filter
 * alert icon) get a circular ring too, everything else a square one.
 */
export function focusTarget(target: HTMLElement): FocusTarget {
  if (target.dataset.navId === 'temp') {
    for (const child of target.children) {
      if (!isGaugeThumbHost(child)) continue
      const r = child.getThumbClientRect()
      if (r) {
        const rect = minSquare(
          { left: r.left, top: r.top, right: r.right, bottom: r.bottom },
          GAUGE_THUMB_RING_MIN
        )
        return { rect, radius: (rect.right - rect.left) / 2 }
      }
    }
  }
  const outer = clientRect(target)
  if (typeof getComputedStyle !== 'function') return { rect: outer, radius: 0 }
  const cs = getComputedStyle(target)
  // Client px per CSS px (Nuxy zooms the document); 1 when layout is unavailable.
  const width = outer.right - outer.left
  const offset = (target as HTMLElement).offsetWidth
  const scale = offset > 0 ? width / offset : 1
  // Sit on the control's own border (one edge instead of border + ring with a seam).
  const border = (parseFloat(cs.borderTopWidth) || 0) * scale
  const rect = {
    left: outer.left + border,
    top: outer.top + border,
    right: outer.right - border,
    bottom: outer.bottom - border,
  }
  const size = Math.min(rect.right - rect.left, rect.bottom - rect.top)
  const raw = cs.borderTopLeftRadius.trim()
  const n = parseFloat(raw)
  if (!raw || !Number.isFinite(n) || size <= 0) return { rect, radius: 0 }
  // Round controls (filter alert, header icons) get a circle; others follow their corners.
  if (raw.endsWith('%')) return { rect, radius: n >= 50 ? size / 2 : 0 }
  const inner = n * scale - border
  return { rect, radius: inner >= size / 2 - 0.5 ? size / 2 : Math.max(0, inner) }
}

/**
 * Pose of the sliding focus ring for `target`, in the card's padding-box coordinates
 * (where an absolutely positioned child's `left/top: 0` sits, inside the border).
 *
 * `card` / `target` are client rects, which include CSS `zoom` (Nuxy zooms the whole
 * document); the result is in the element's own CSS px, so rect values are divided by
 * `zoom`. `cardBorder` comes from computed styles (already CSS px). `radius` is the
 * CSS border-radius (0 = square; half the box = circle).
 */
export function ringPose(
  card: SpatialRect,
  target: SpatialRect,
  cardBorder: { left: number; top: number },
  radius = 0,
  zoom = 1
): RingPose {
  const z = zoom > 0 && Number.isFinite(zoom) ? zoom : 1
  const pad = RING_GAP + RING_WIDTH
  return {
    x: (target.left - card.left) / z - cardBorder.left - pad,
    y: (target.top - card.top) / z - cardBorder.top - pad,
    width: (target.right - target.left) / z + pad * 2,
    height: (target.bottom - target.top) / z + pad * 2,
    // Pad grows the box; grow the radius the same amount so a circle stays a circle.
    radius: radius > 0 ? radius / z + pad : 0,
  }
}

export function ringStyle(pose: RingPose): {
  transform: string
  width: string
  height: string
  borderRadius: string
} {
  return {
    transform: `translate(${pose.x}px, ${pose.y}px)`,
    width: `${pose.width}px`,
    height: `${pose.height}px`,
    borderRadius: `${pose.radius}px`,
  }
}
