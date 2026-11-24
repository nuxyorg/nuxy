/** Same length and curve as `<nuxy-option-stepper>` (Download Manager concurrent). */
export const SLIDE_MS = 260
export const SLIDE_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)'

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined'
    ? (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false)
    : false
}

/**
 * Vertical page slide: `dir` 1 = down the list (new page from below, old exits up);
 * `-1` = up the list (new from above, old exits down).
 */
export function slidePages(
  current: HTMLElement | null,
  leaving: HTMLElement | null,
  dir: 1 | -1
): void {
  const timing: KeyframeAnimationOptions = { duration: SLIDE_MS, easing: SLIDE_EASE }
  const animate = (el: HTMLElement | null, frames: Keyframe[]): void => {
    if (el && typeof el.animate === 'function') el.animate(frames, timing)
  }
  animate(current, [
    { transform: `translateY(${dir * 40}%)`, opacity: 0, filter: 'blur(2px)' },
    { transform: 'translateY(0)', opacity: 1, filter: 'blur(0)' },
  ])
  animate(leaving, [
    { transform: 'translateY(0)', opacity: 1, filter: 'blur(0)' },
    { transform: `translateY(${-dir * 40}%)`, opacity: 0, filter: 'blur(2px)' },
  ])
}
