/** CSS motion token mirror — keep in sync with `ui-default/src/styles/base.css`. */

export type AnimationsMode = 'full' | 'reduced' | 'off'

export const Motion = {
  duration: {
    instant: 0,
    fast: 100,
    normal: 150,
    moderate: 200,
  },
  ease: {
    out: 'cubic-bezier(0.16, 1, 0.3, 1)',
    standard: 'cubic-bezier(0.4, 0, 0.2, 1)',
    in: 'cubic-bezier(0.4, 0, 1, 1)',
  },
} as const

/** Selection-indicator slide — mirrors `--motion-duration-normal`. */
export const INDICATOR_SLIDE_MS = Motion.duration.normal

const MODES = new Set<AnimationsMode>(['full', 'reduced', 'off'])

function parseConfigMode(config: string | undefined | null): AnimationsMode {
  if (config && MODES.has(config as AnimationsMode)) return config as AnimationsMode
  return 'full'
}

/** Effective mode from config ∩ OS prefers-reduced-motion. */
export function resolveAnimationsMode(
  config: string | undefined | null,
  osPrefersReduced: boolean
): AnimationsMode {
  const cfg = parseConfigMode(config)
  if (cfg === 'off') return 'off'
  if (cfg === 'reduced' || osPrefersReduced) return 'reduced'
  return 'full'
}

/** Read only `<html data-animations>` — never re-derive from config/OS here. */
export function getAnimationsMode(
  root: ParentNode | null | undefined = typeof document !== 'undefined'
    ? document.documentElement
    : null
): AnimationsMode {
  const raw =
    root && 'getAttribute' in root ? (root as Element).getAttribute('data-animations') : null
  if (raw && MODES.has(raw as AnimationsMode)) return raw as AnimationsMode
  return 'full'
}

export function prefersOsReducedMotion(
  matchMediaFn: ((query: string) => MediaQueryList) | undefined = typeof window !== 'undefined'
    ? window.matchMedia?.bind(window)
    : undefined
): boolean {
  return matchMediaFn?.('(prefers-reduced-motion: reduce)').matches ?? false
}

/** Resolve and write `<html data-animations="…">`. */
export function applyAnimationsMode(
  config: string | undefined | null,
  osPrefersReduced: boolean = prefersOsReducedMotion(),
  root: Element | null | undefined = typeof document !== 'undefined'
    ? document.documentElement
    : null
): AnimationsMode {
  const mode = resolveAnimationsMode(config, osPrefersReduced)
  root?.setAttribute('data-animations', mode)
  return mode
}

/**
 * Exit animations (tool close, modal, select, dropdown menu) are opt-in: the
 * `exitAnimations` setting writes `<html data-exit-animations="on|off">`.
 * Without it, closed UI disappears at once (the pre-motion-system behavior).
 */
export function applyExitAnimations(
  enabled: boolean | undefined | null,
  root: Element | null | undefined = typeof document !== 'undefined'
    ? document.documentElement
    : null
): void {
  root?.setAttribute('data-exit-animations', enabled ? 'on' : 'off')
}

export function exitAnimationsEnabled(
  root: Element | null | undefined = typeof document !== 'undefined'
    ? document.documentElement
    : null
): boolean {
  return root?.getAttribute('data-exit-animations') === 'on'
}

export type AnimateReducedBehavior = 'fade' | 'skip'

function opacityOnlyKeyframes(keyframes: Keyframe[]): Keyframe[] {
  return keyframes.map((kf) => {
    const opacity = typeof kf.opacity === 'number' ? kf.opacity : Number(kf.opacity)
    return { opacity: Number.isFinite(opacity) ? opacity : 1 }
  })
}

/**
 * WAAPI wrapper that honors `<html data-animations>`:
 * - `off` → no-op (null)
 * - `reduced` → opacity-only at fast duration (`reduced: 'fade'`, default) or skip
 * - `full` → pass-through
 */
export function animate(
  el: Element | null | undefined,
  keyframes: Keyframe[],
  options?: KeyframeAnimationOptions,
  extras?: { reduced?: AnimateReducedBehavior }
): Animation | null {
  if (!el || typeof (el as HTMLElement).animate !== 'function') return null
  const mode = getAnimationsMode()
  if (mode === 'off') return null

  if (mode === 'reduced') {
    if (extras?.reduced === 'skip') return null
    return (el as HTMLElement).animate(opacityOnlyKeyframes(keyframes), {
      ...options,
      duration: Motion.duration.fast,
    })
  }

  return (el as HTMLElement).animate(keyframes, options)
}

/** True when motion beyond opacity fades should be skipped (`mode === 'off'`). */
export function motionEnabled(level: 'full' | 'reduced' = 'full'): boolean {
  const mode = getAnimationsMode()
  if (mode === 'off') return false
  if (level === 'full') return mode === 'full'
  return true
}

/** Default exit: opacity-led, small Y + scale (stripped under reduced via `animate`). */
export const DEFAULT_EXIT_KEYFRAMES: Keyframe[] = [
  { opacity: 1, transform: 'translateY(0px) scale(1)' },
  { opacity: 0, transform: 'translateY(6px) scale(0.98)' },
]

/**
 * Animate an element out, then resolve. No-op (immediate) when exit animations
 * are off (the default) or `animate` returns null (`off`, missing el). Cancellation of the WAAPI animation still resolves
 * so callers never hang waiting on `finished`.
 */
export async function animateOut(
  el: Element | null | undefined,
  keyframes: Keyframe[] = DEFAULT_EXIT_KEYFRAMES,
  options?: KeyframeAnimationOptions
): Promise<void> {
  if (!exitAnimationsEnabled()) return
  const anim = animate(el, keyframes, {
    duration: Motion.duration.normal,
    easing: Motion.ease.in,
    fill: 'forwards',
    ...options,
  })
  if (!anim) return
  try {
    await anim.finished
  } catch {
    // Cancelled or aborted — treat as done so unmount can proceed.
  }
}
