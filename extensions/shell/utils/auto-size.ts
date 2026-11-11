import type { ToolWindowSize } from '@nuxyorg/core'
import type { Size } from '../types.ts'

/** Smallest auto width — keeps the omnibar and footer hints usable. */
export const MIN_AUTO_WIDTH = 360
/** Smallest auto height — omnibar + footer + a little content. */
export const MIN_AUTO_HEIGHT = 120

export interface NaturalSize {
  width: number
  height: number
}

interface SizeLimits {
  windowWidth?: unknown
  windowMaxHeight?: unknown
}

function toPx(value: unknown, fallback: number): number {
  const n = typeof value === 'number' ? value : parseFloat(String(value ?? ''))
  return Number.isFinite(n) && n > 0 ? n : fallback
}

function resolveDimension(
  spec: ToolWindowSize['width'],
  natural: number,
  min: number,
  max: number
): number | null {
  if (spec === undefined) return null
  const raw = spec === 'auto' ? Math.ceil(natural - 0.01) : spec
  return Math.min(Math.max(raw, Math.min(min, max)), max)
}

/**
 * Target shell size for a tool that declares `behavior.windowSize`, given the
 * content's measured natural size. Returns null when the tool uses the default layout.
 */
export function resolveToolWindowSize(
  spec: ToolWindowSize | null | undefined,
  natural: NaturalSize,
  settings: SizeLimits
): Size | null {
  if (!spec) return null
  const maxW = toPx(settings.windowWidth, 800)
  const maxH = toPx(settings.windowMaxHeight, 600)
  return {
    width: resolveDimension(spec.width, natural.width, MIN_AUTO_WIDTH, maxW),
    height: resolveDimension(spec.height, natural.height, MIN_AUTO_HEIGHT, maxH),
  }
}

/** True while a CSS width/max-width transition is running on the element. */
export function isWidthTransitioning(el: HTMLElement): boolean {
  const animations = typeof el.getAnimations === 'function' ? el.getAnimations() : []
  return animations.some((a) => {
    const prop = (a as Animation & { transitionProperty?: string }).transitionProperty
    return (prop === 'width' || prop === 'max-width') && a.playState === 'running'
  })
}

/**
 * Measures the container's content size without letting the browser paint the
 * intermediate state: inline styles are swapped, read, and restored synchronously.
 * Width is measured first (max-content, capped), then height at that width.
 * `toolEl` is the mounted tool element, whose collapsed overflow is added to the height.
 *
 * Returns null while a width transition is running — measuring would cancel it and
 * make the width jump; callers retry once it settles.
 */
export function measureNaturalSize(
  container: HTMLElement,
  spec: ToolWindowSize,
  settings: SizeLimits,
  toolEl?: HTMLElement | null
): NaturalSize | null {
  if (isWidthTransitioning(container)) return null
  const maxW = toPx(settings.windowWidth, 800)
  const maxH = toPx(settings.windowMaxHeight, 600)
  const style = container.style
  const saved = style.cssText

  style.transition = 'none'
  style.maxWidth = `${maxW}px`
  style.maxHeight = `${maxH}px`
  style.height = spec.height === undefined ? `${maxH}px` : 'auto'
  style.width = spec.width === 'auto' ? 'max-content' : `${maxW}px`
  // +1 guards against sub-pixel max-content widths that would otherwise wrap text.
  const width = container.offsetWidth + 1
  style.width = `${width}px`
  // The tool area is `flex: 1 1 0`, so with an auto-height shell it collapses to ~0.
  // Its overflow (scrollHeight − clientHeight) is exactly the content it could not show.
  const overflow = toolEl ? Math.max(0, toolEl.scrollHeight - toolEl.clientHeight) : 0
  const height = container.offsetHeight + overflow

  // Restore in two steps: first the original values with transitions still off (so the
  // browser does not record "measured size → original size" as a transition to run),
  // then the original transition. The next real size change animates from the original.
  style.cssText = saved
  style.transition = 'none'
  void container.offsetWidth
  style.cssText = saved
  void container.offsetWidth
  return { width, height }
}
