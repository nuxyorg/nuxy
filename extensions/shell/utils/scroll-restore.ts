export interface ScrollHold {
  /** The caller's transition is over; stop once the content has settled too. */
  finish(): void
  /** Stop now. */
  cancel(): void
}

/**
 * Where the main screen's results panel was scrolled, in terms that survive the panel
 * being re-created with content that loads in over time (provider zones opening above
 * or below the tools): the very bottom, or the selected row's spot in the viewport.
 */
export type ScrollAnchor =
  | { kind: 'bottom' }
  | { kind: 'row'; offset: number; scrollTop: number }
  | { kind: 'top'; scrollTop: number }

const ACTIVE_ROW = 'nuxy-list-item[active]'
/** Within this many px of the end counts as "scrolled to the bottom". */
const BOTTOM_SLACK_PX = 2

function activeRowOffset(el: HTMLElement): number | null {
  // Not component code: the shell's results panel, measured from outside its render.
  // eslint-disable-next-line no-restricted-syntax
  const row = el.querySelector(ACTIVE_ROW)
  if (!row) return null
  return row.getBoundingClientRect().top - el.getBoundingClientRect().top
}

/** `zoom`: the document CSS zoom — rects are zoomed, scrollTop is not. */
export function captureScrollAnchor(el: HTMLElement, zoom: number): ScrollAnchor | null {
  const max = el.scrollHeight - el.clientHeight
  if (el.scrollTop <= 0 || max <= 0) return null
  if (max - el.scrollTop <= BOTTOM_SLACK_PX) return { kind: 'bottom' }
  const offset = activeRowOffset(el)
  if (offset !== null) return { kind: 'row', offset: offset / zoom, scrollTop: el.scrollTop }
  return { kind: 'top', scrollTop: el.scrollTop }
}

export function resolveAnchorTop(el: HTMLElement, anchor: ScrollAnchor, zoom: number): number {
  if (anchor.kind === 'bottom') return Math.max(0, el.scrollHeight - el.clientHeight)
  if (anchor.kind === 'row') {
    const offset = activeRowOffset(el)
    if (offset !== null) return Math.max(0, el.scrollTop + offset / zoom - anchor.offset)
  }
  return anchor.scrollTop
}

export interface HoldScrollOptions {
  /** Keep holding at least this long after `finish()`. Default 150. */
  minMs?: number
  /** Frames the panel size must stay unchanged after `finish()` before letting go. Default 10. */
  stableFrames?: number
  /** Hard stop this long after `finish()`, even if the content keeps changing. Default 1500. */
  maxMs?: number
  /** Polled each frame; true hands the scroll back (e.g. the selection moved). */
  shouldStop?: () => boolean
  raf?: (cb: () => void) => unknown
  now?: () => number
}

/**
 * Re-applies a scroll target every frame while the shell springs back from a tool.
 * The panel is re-created on return; while the container is still at the taller tool
 * height the browser clamps `scrollTop`, and provider results arrive (and their zones
 * animate open) after that — so a one-off restore is lost. Holds until `finish()`,
 * then until the panel's scroll/client heights stop changing.
 */
export function holdScroll(
  getEl: () => HTMLElement | null,
  resolveTop: (el: HTMLElement) => number,
  options: HoldScrollOptions = {}
): ScrollHold {
  const raf = options.raf ?? ((cb: () => void) => requestAnimationFrame(cb))
  const now = options.now ?? (() => performance.now())
  const minMs = options.minMs ?? 150
  const stableFrames = options.stableFrames ?? 10
  const maxMs = options.maxMs ?? 1500
  let stopped = false
  let finishedAt: number | null = null
  let watched: HTMLElement | null = null
  let lastSize = ''
  let stableCount = 0

  const unwatch = (): void => {
    if (!watched) return
    watched.removeEventListener('wheel', stop)
    watched.removeEventListener('pointerdown', stop)
    watched = null
  }
  function stop(): void {
    stopped = true
    unwatch()
  }

  const frame = (): void => {
    if (stopped) return
    if (options.shouldStop?.()) {
      stop()
      return
    }
    const el = getEl()
    if (el) {
      if (el !== watched) {
        unwatch()
        watched = el
        el.addEventListener('wheel', stop, { passive: true })
        el.addEventListener('pointerdown', stop)
      }
      const top = resolveTop(el)
      if (Math.abs(el.scrollTop - top) >= 1) el.scrollTop = top
      const size = `${el.scrollHeight}:${el.clientHeight}`
      stableCount = size === lastSize ? stableCount + 1 : 0
      lastSize = size
    }
    if (finishedAt !== null) {
      const elapsed = now() - finishedAt
      if (elapsed >= maxMs || (elapsed >= minMs && el && stableCount >= stableFrames)) {
        stop()
        return
      }
    }
    raf(frame)
  }
  raf(frame)

  return {
    finish() {
      if (finishedAt === null) finishedAt = now()
    },
    cancel: stop,
  }
}
