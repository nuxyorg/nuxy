import { INDICATOR_SLIDE_MS as MOTION_INDICATOR_MS } from '../../../shared/motion'

export type ListIndicatorState = {
  wasHidden: boolean
  /** `performance.now()` until which a navigation slide is still running. */
  slidingUntil?: number
}

/** Matches the `.indicator` transform/height(/width) slide; re-exported from Motion. */
export const INDICATOR_SLIDE_MS = MOTION_INDICATOR_MS

export type IndicatorUpdateOptions = {
  visibleClass?: string
  /**
   * The update comes from a size change, not navigation. It is applied without a
   * transition: a row that grows over several frames fires a resize each frame,
   * and restarting the slide transition every time leaves the highlight lagging
   * (and overflowing a shrinking row). A slide already running is kept, though,
   * so a row that resizes as it becomes active does not cut the slide short.
   */
  resize?: boolean
}

/** Whether this update should jump straight to the target instead of animating. */
function shouldSnap(state: ListIndicatorState, options: IndicatorUpdateOptions): boolean {
  if (state.wasHidden) return true
  if (!options.resize) return false
  return performance.now() >= (state.slidingUntil ?? 0)
}

/** State after an update: a non-resize animated move starts a new slide window. */
function nextState(
  state: ListIndicatorState,
  options: IndicatorUpdateOptions,
  snap: boolean
): ListIndicatorState {
  if (snap || options.resize) return { wasHidden: false, slidingUntil: state.slidingUntil }
  return { wasHidden: false, slidingUntil: performance.now() + INDICATOR_SLIDE_MS }
}

export type ListIndicatorStyle = {
  transform: string
  height: string
  visible: boolean
}

export function createListIndicatorState(): ListIndicatorState {
  return { wasHidden: true }
}

/**
 * Indicator pose for the absolutely-positioned highlight bar. CSS transitions
 * both `transform` and `height` via `--motion-transform-duration` (0 under
 * reduced/off so the bar snaps); resize updates still bypass the transition.
 */
export function computeListIndicatorPosition(
  target: HTMLElement
): Pick<ListIndicatorStyle, 'transform' | 'height'> {
  return {
    transform: `translateY(${target.offsetTop}px)`,
    height: `${target.offsetHeight}px`,
  }
}

export function listIndicatorStyleForTarget(target: HTMLElement | null): ListIndicatorStyle {
  if (!target) {
    return { transform: '', height: '', visible: false }
  }
  const { transform, height } = computeListIndicatorPosition(target)
  return { transform, height, visible: true }
}

export function resolveActiveItem(
  container: ParentNode,
  activeIndex: number | null | undefined,
  itemSelector: string
): HTMLElement | null {
  if (activeIndex === null || activeIndex === undefined || isNaN(activeIndex) || activeIndex < 0) {
    return null
  }
  const items = Array.from(container.querySelectorAll<HTMLElement>(itemSelector))
  return items[activeIndex] ?? null
}

/** nuxy-grid-item uses display:contents — measure the inner button for layout offsets. */
export function resolveGridIndicatorTarget(item: HTMLElement | null): HTMLElement | null {
  if (!item) return null
  if (item.tagName.toLowerCase() === 'nuxy-grid-item') {
    return item.shadowRoot?.querySelector<HTMLElement>('.nuxy-grid-item') ?? item
  }
  return item
}

export function findListIndicatorElement(
  host: { shadowRoot: ShadowRoot | null },
  selector = '.indicator'
): HTMLElement | null {
  return host.shadowRoot?.querySelector<HTMLElement>(selector) ?? null
}

export function resetListIndicatorElement(indicator: HTMLElement): void {
  indicator.style.transition = 'none'
  indicator.style.transform = 'translateY(0px)'
  indicator.style.height = '0px'
  void indicator.offsetHeight
  indicator.style.transition = ''
}

/**
 * Imperatively position a list indicator element (shadow-DOM `.indicator` bar).
 * Handles the snap-on-first-show transition so CSS animations do not run from 0.
 */
export function updateListIndicatorElement(
  indicator: HTMLElement,
  target: HTMLElement | null,
  state: ListIndicatorState,
  options: IndicatorUpdateOptions = {}
): ListIndicatorState {
  const visibleClass = options.visibleClass ?? 'visible'

  if (!target) {
    indicator.classList.remove(visibleClass)
    resetListIndicatorElement(indicator)
    return { wasHidden: true }
  }

  const snap = shouldSnap(state, options)
  if (snap) {
    indicator.style.transition = 'none'
  }

  const { transform, height } = computeListIndicatorPosition(target)
  indicator.style.transform = transform
  indicator.style.height = height
  indicator.classList.add(visibleClass)

  if (snap) {
    void indicator.offsetHeight
    indicator.style.transition = ''
  }

  return nextState(state, options, snap)
}

export type IndicatorResizeTracker = {
  /** Observe exactly these targets (plus the host); call when items are added or removed. */
  sync(targets: Iterable<Element>): void
  disconnect(): void
}

/**
 * Calls `onResize` when the host or any synced target changes size. Mutation
 * observers only see rows come and go; a row that grows in place (text wraps,
 * an image loads, a progress bar renders) and rows above it that push it down
 * only show up as size changes. ResizeObserver runs after layout and before
 * paint, so the indicator can be re-measured in the same frame.
 */
export function trackIndicatorResize(host: Element, onResize: () => void): IndicatorResizeTracker {
  if (typeof ResizeObserver === 'undefined') {
    return { sync() {}, disconnect() {} }
  }
  const observer = new ResizeObserver(() => onResize())
  observer.observe(host)
  let observed = new Set<Element>()
  return {
    sync(targets) {
      const next = new Set(targets)
      for (const el of observed) if (!next.has(el)) observer.unobserve(el)
      for (const el of next) if (!observed.has(el)) observer.observe(el)
      observed = next
    },
    disconnect() {
      observer.disconnect()
      observed.clear()
    },
  }
}

export type GridIndicatorStyle = {
  transform: string
  width: string
  height: string
}

/**
 * Grid pose: CSS transitions `transform`, `width`, and `height` together via
 * `--motion-transform-duration` (0 under reduced/off). Same resize snap rules
 * as {@link computeListIndicatorPosition}.
 */
export function computeGridIndicatorPosition(target: HTMLElement): GridIndicatorStyle {
  return {
    transform: `translate(${target.offsetLeft}px, ${target.offsetTop}px)`,
    width: `${target.offsetWidth}px`,
    height: `${target.offsetHeight}px`,
  }
}

export function resetGridIndicatorElement(indicator: HTMLElement): void {
  indicator.style.transition = 'none'
  indicator.style.transform = 'translate(0px, 0px)'
  indicator.style.width = '0px'
  indicator.style.height = '0px'
  void indicator.offsetHeight
  indicator.style.transition = ''
}

/** Grid counterpart of {@link updateListIndicatorElement} — slides on both axes. */
export function updateGridIndicatorElement(
  indicator: HTMLElement,
  target: HTMLElement | null,
  state: ListIndicatorState,
  options: IndicatorUpdateOptions = {}
): ListIndicatorState {
  const visibleClass = options.visibleClass ?? 'visible'

  if (!target) {
    indicator.classList.remove(visibleClass)
    resetGridIndicatorElement(indicator)
    return { wasHidden: true }
  }

  const snap = shouldSnap(state, options)
  if (snap) {
    indicator.style.transition = 'none'
  }

  const { transform, width, height } = computeGridIndicatorPosition(target)
  indicator.style.transform = transform
  indicator.style.width = width
  indicator.style.height = height
  indicator.classList.add(visibleClass)

  if (snap) {
    void indicator.offsetHeight
    indicator.style.transition = ''
  }

  return nextState(state, options, snap)
}
