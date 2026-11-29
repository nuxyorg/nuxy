import { getAnimationsMode } from '../../../shared/motion'
import { DEFAULT_SCROLL_SPEED } from './scroll-into-view'

/**
 * Horizontal counterpart of `smoothScrollIntoViewIfNeeded`: keeps the focused item
 * of a horizontal strip (thumbnails, chips, tabs) in view with one item of
 * look-ahead in the direction of travel, gliding `scrollLeft` with the same
 * frame-rate independent lerp the vertical lists use.
 *
 * State is kept per container, so a strip can animate while a vertical list
 * next to it does too.
 */

export type InlineScrollBias = 'left' | 'right'

export interface InlineScrollTargetInput {
  /** Item edges, in viewport px. */
  elLeft: number
  elRight: number
  /** Container edges, in viewport px. */
  viewLeft: number
  viewRight: number
  scrollLeft: number
  /** Largest valid scrollLeft. */
  max: number
  /** Direction of travel — adds look-ahead on that side and never scrolls the other way. */
  bias?: InlineScrollBias
  /** Look-ahead in px; defaults to the item's own width (one item). */
  padding?: number
}

export interface SmoothScrollInlineOptions {
  bias?: InlineScrollBias
  padding?: number
  /** Fraction of remaining distance applied per 60 Hz frame (0–1). */
  speed?: number
  instant?: boolean
}

const MANUAL_SCROLL_CANCEL_PX = 1.5

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(v, max))

export function computeInlineScrollTarget(input: InlineScrollTargetInput): number {
  const { elLeft, elRight, viewLeft, viewRight, scrollLeft, max, bias } = input
  const width = elRight - elLeft
  const padding = bias
    ? input.padding !== undefined && Number.isFinite(input.padding) && input.padding >= 0
      ? input.padding
      : width
    : 0
  const left = bias === 'left' ? elLeft - padding : elLeft
  const right = bias === 'right' ? elRight + padding : elRight

  let target = scrollLeft
  if (right > viewRight && bias !== 'left') target += right - viewRight
  else if (left < viewLeft && bias !== 'right') target -= viewLeft - left
  return clamp(target, 0, max)
}

interface Anim {
  target: number
  speed: number
  lastWritten: number
  lastFrame: number | null
}

const anims = new WeakMap<HTMLElement, Anim>()
const running = new Set<HTMLElement>()

function stop(container: HTMLElement): void {
  anims.delete(container)
  running.delete(container)
}

function glide(container: HTMLElement, target: number, speed: number): void {
  const existing = anims.get(container)
  if (existing) {
    existing.target = target
    existing.speed = speed
    return
  }
  const anim: Anim = { target, speed, lastWritten: container.scrollLeft, lastFrame: null }
  anims.set(container, anim)
  running.add(container)

  const step = (timestamp: number) => {
    if (anims.get(container) !== anim) return
    // Wheel / drag moved the strip somewhere we didn't put it — hand control back.
    if (Math.abs(container.scrollLeft - anim.lastWritten) > MANUAL_SCROLL_CANCEL_PX) {
      stop(container)
      return
    }
    const rawDt = anim.lastFrame !== null ? timestamp - anim.lastFrame : 0
    const dt = rawDt > 0 ? Math.min(rawDt, 100) : 1000 / 60
    anim.lastFrame = timestamp

    const diff = anim.target - container.scrollLeft
    if (Math.abs(diff) < 1) {
      container.scrollLeft = anim.target
      stop(container)
      return
    }
    const factor = 1 - Math.pow(1 - anim.speed, (dt * 60) / 1000)
    container.scrollLeft += diff * factor
    anim.lastWritten = container.scrollLeft
    requestAnimationFrame(step)
  }
  requestAnimationFrame(step)
}

export function smoothScrollInlineIntoView(
  el: HTMLElement,
  container: HTMLElement,
  options: SmoothScrollInlineOptions = {}
): void {
  const max = Math.max(0, container.scrollWidth - container.clientWidth)
  if (max <= 0) return

  const elRect = el.getBoundingClientRect()
  const viewRect = container.getBoundingClientRect()
  const target = computeInlineScrollTarget({
    elLeft: elRect.left,
    elRight: elRect.right,
    viewLeft: viewRect.left,
    viewRight: viewRect.right,
    // Directional nav measures from the live position so a reversed key turns
    // around immediately (same rule as the vertical lists).
    scrollLeft: container.scrollLeft,
    max,
    bias: options.bias,
    padding: options.padding,
  })

  if (options.instant || getAnimationsMode() !== 'full') {
    stop(container)
    container.scrollLeft = target
    return
  }
  if (target === container.scrollLeft && !anims.has(container)) return

  const speed =
    options.speed !== undefined && Number.isFinite(options.speed) && options.speed > 0
      ? Math.min(1, options.speed)
      : DEFAULT_SCROLL_SPEED
  glide(container, target, speed)
}

/** @internal Resets in-flight animations between unit tests. */
export function resetInlineScrollStateForTest(): void {
  for (const c of running) anims.delete(c)
  running.clear()
}
