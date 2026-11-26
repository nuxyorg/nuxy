import { Motion, animate, getAnimationsMode } from './motion.ts'

/** Same length and curve as motion moderate / ease-out tokens. */
export const SLIDE_MS = Motion.duration.moderate
export const SLIDE_EASE = Motion.ease.out

/** True when callers should skip calling into slide (effective mode is `off`). */
export function prefersReducedMotion(): boolean {
  return getAnimationsMode() === 'off'
}

/**
 * Vertical page slide: `dir` 1 = down the list (new page from below, old exits up);
 * `-1` = up the list (new from above, old exits down).
 * Honors `data-animations`: full slide, reduced opacity fade, off no-op.
 */
export function slidePages(
  current: HTMLElement | null,
  leaving: HTMLElement | null,
  dir: 1 | -1
): void {
  const timing: KeyframeAnimationOptions = { duration: SLIDE_MS, easing: SLIDE_EASE }
  animate(
    current,
    [
      { transform: `translateY(${dir * 40}%)`, opacity: 0, filter: 'blur(2px)' },
      { transform: 'translateY(0)', opacity: 1, filter: 'blur(0)' },
    ],
    timing,
    { reduced: 'fade' }
  )
  animate(
    leaving,
    [
      { transform: 'translateY(0)', opacity: 1, filter: 'blur(0)' },
      { transform: `translateY(${-dir * 40}%)`, opacity: 0, filter: 'blur(2px)' },
    ],
    timing,
    { reduced: 'fade' }
  )
}
