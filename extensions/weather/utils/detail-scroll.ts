/** Fraction of the viewport scrolled by ↑↓ when the detail panel is focused. */
export const DETAIL_LINE_RATIO = 0.25
/** Leave a small overlap when paging with PgUp/PgDn. */
export const DETAIL_PAGE_GAP = 24
/** Per-frame lerp factor (same curve as list scroll-into-view, slightly snappier). */
export const DETAIL_SCROLL_SPEED = 0.28
/** Abandon the chase if the user scrolls the wheel past this many px. */
const MANUAL_CANCEL_PX = 1.5

export type DetailScrollMode = 'line' | 'page'

/** Pixels to move for one line or one page, given the scroller's clientHeight. */
export function detailScrollStep(clientHeight: number, mode: DetailScrollMode): number {
  if (mode === 'page') return Math.max(48, clientHeight - DETAIL_PAGE_GAP)
  return Math.max(32, Math.round(clientHeight * DETAIL_LINE_RATIO))
}

/** True when the element has vertical overflow (can scroll at all). */
export function canScrollOverflow(el: { scrollHeight: number; clientHeight: number }): boolean {
  return el.scrollHeight > el.clientHeight + 1
}

let animId: number | null = null
let targetTop: number | null = null
let container: HTMLElement | null = null
let lastWrittenTop: number | null = null
let lastFrameTime: number | null = null

/** Cancel an in-flight detail scroll (city change, disconnect, …). */
export function stopDetailScroll(): void {
  if (animId !== null) cancelAnimationFrame(animId)
  animId = null
  targetTop = null
  container = null
  lastWrittenTop = null
  lastFrameTime = null
}

/**
 * Smoothly scroll `el` by `delta` px. Holding a key updates the target while a
 * single rAF loop chases it — no stacked `behavior: 'smooth'` animations.
 */
export function smoothScrollDetailBy(
  el: HTMLElement,
  delta: number,
  speed = DETAIL_SCROLL_SPEED
): void {
  const max = Math.max(0, el.scrollHeight - el.clientHeight)
  if (max <= 0) return
  const base = targetTop !== null && container === el ? targetTop : el.scrollTop
  targetTop = Math.min(max, Math.max(0, base + delta))
  container = el

  if (animId !== null) return

  lastWrittenTop = el.scrollTop
  lastFrameTime = null
  const animate = (timestamp: number): void => {
    if (!container || targetTop === null) {
      stopDetailScroll()
      return
    }
    if (
      lastWrittenTop !== null &&
      Math.abs(container.scrollTop - lastWrittenTop) > MANUAL_CANCEL_PX
    ) {
      stopDetailScroll()
      return
    }

    const rawDt = lastFrameTime !== null ? timestamp - lastFrameTime : 0
    const dt = rawDt > 0 ? Math.min(rawDt, 100) : 1000 / 60
    lastFrameTime = timestamp

    const diff = targetTop - container.scrollTop
    if (Math.abs(diff) < 1) {
      container.scrollTop = targetTop
      stopDetailScroll()
      return
    }

    const factor = 1 - Math.pow(1 - speed, (dt * 60) / 1000)
    container.scrollTop += diff * factor
    lastWrittenTop = container.scrollTop
    animId = requestAnimationFrame(animate)
  }
  animId = requestAnimationFrame(animate)
}

/** @internal Exposed for tests. */
export function detailScrollTargetForTest(): number | null {
  return targetTop
}
