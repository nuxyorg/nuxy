// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  Motion,
  INDICATOR_SLIDE_MS,
  resolveAnimationsMode,
  getAnimationsMode,
  animate,
  animateOut,
  applyAnimationsMode,
  applyExitAnimations,
  exitAnimationsEnabled,
  prefersOsReducedMotion,
  DEFAULT_EXIT_KEYFRAMES,
} from '../motion.ts'

describe('Motion tokens', () => {
  it('mirrors the CSS duration and ease tokens', () => {
    expect(Motion.duration).toEqual({ instant: 0, fast: 100, normal: 150, moderate: 200 })
    expect(Motion.ease.out).toBe('cubic-bezier(0.16, 1, 0.3, 1)')
    expect(Motion.ease.standard).toBe('cubic-bezier(0.4, 0, 0.2, 1)')
    expect(Motion.ease.in).toBe('cubic-bezier(0.4, 0, 1, 1)')
  })

  it('exposes INDICATOR_SLIDE_MS as the normal duration', () => {
    expect(INDICATOR_SLIDE_MS).toBe(Motion.duration.normal)
    expect(INDICATOR_SLIDE_MS).toBe(150)
  })
})

describe('resolveAnimationsMode', () => {
  it('returns off when config is off regardless of OS', () => {
    expect(resolveAnimationsMode('off', false)).toBe('off')
    expect(resolveAnimationsMode('off', true)).toBe('off')
  })

  it('returns reduced when config is reduced', () => {
    expect(resolveAnimationsMode('reduced', false)).toBe('reduced')
  })

  it('returns reduced when OS prefers reduced motion even if config is full', () => {
    expect(resolveAnimationsMode('full', true)).toBe('reduced')
  })

  it('returns full when config is full and OS does not prefer reduced', () => {
    expect(resolveAnimationsMode('full', false)).toBe('full')
  })

  it('defaults unknown config to full (then OS may reduce)', () => {
    expect(resolveAnimationsMode(undefined, false)).toBe('full')
    expect(resolveAnimationsMode('weird', true)).toBe('reduced')
  })
})

describe('getAnimationsMode / applyAnimationsMode', () => {
  afterEach(() => {
    document.documentElement.removeAttribute('data-animations')
    vi.restoreAllMocks()
  })

  it('reads only the data-animations attribute', () => {
    document.documentElement.setAttribute('data-animations', 'reduced')
    expect(getAnimationsMode()).toBe('reduced')
    document.documentElement.setAttribute('data-animations', 'off')
    expect(getAnimationsMode()).toBe('off')
  })

  it('defaults to full when the attribute is missing or invalid', () => {
    expect(getAnimationsMode()).toBe('full')
    document.documentElement.setAttribute('data-animations', 'nope')
    expect(getAnimationsMode()).toBe('full')
  })

  it('writes the effective mode to data-animations', () => {
    const mode = applyAnimationsMode('full', false)
    expect(mode).toBe('full')
    expect(document.documentElement.getAttribute('data-animations')).toBe('full')

    applyAnimationsMode('full', true)
    expect(document.documentElement.getAttribute('data-animations')).toBe('reduced')

    applyAnimationsMode('off', true)
    expect(document.documentElement.getAttribute('data-animations')).toBe('off')
  })
})

describe('animate()', () => {
  let el: HTMLElement
  let animateSpy: ReturnType<typeof vi.fn>

  beforeEach(() => {
    el = document.createElement('div')
    animateSpy = vi.fn().mockReturnValue({ cancel: vi.fn() })
    el.animate = animateSpy as unknown as typeof el.animate
    document.documentElement.setAttribute('data-animations', 'full')
    document.documentElement.setAttribute('data-exit-animations', 'on')
  })

  afterEach(() => {
    document.documentElement.removeAttribute('data-animations')
    document.documentElement.removeAttribute('data-exit-animations')
    vi.restoreAllMocks()
  })

  const frames: Keyframe[] = [
    { transform: 'translateY(40%)', opacity: 0, filter: 'blur(2px)' },
    { transform: 'translateY(0)', opacity: 1, filter: 'blur(0)' },
  ]
  const opts: KeyframeAnimationOptions = { duration: 200, easing: Motion.ease.out }

  it('runs full keyframes under full mode', () => {
    const anim = animate(el, frames, opts)
    expect(anim).not.toBeNull()
    expect(animateSpy).toHaveBeenCalledWith(frames, opts)
  })

  it('returns null and does not call animate under off', () => {
    document.documentElement.setAttribute('data-animations', 'off')
    expect(animate(el, frames, opts)).toBeNull()
    expect(animateSpy).not.toHaveBeenCalled()
  })

  it('skips under reduced when reduced:"skip"', () => {
    document.documentElement.setAttribute('data-animations', 'reduced')
    expect(animate(el, frames, opts, { reduced: 'skip' })).toBeNull()
    expect(animateSpy).not.toHaveBeenCalled()
  })

  it('fades opacity only at fast duration under reduced (default)', () => {
    document.documentElement.setAttribute('data-animations', 'reduced')
    animate(el, frames, opts)
    expect(animateSpy).toHaveBeenCalledWith(
      [{ opacity: 0 }, { opacity: 1 }],
      expect.objectContaining({ duration: Motion.duration.fast })
    )
  })
})

describe('animateOut()', () => {
  let el: HTMLElement
  let animateSpy: ReturnType<typeof vi.fn>
  let finished: Promise<void>
  let resolveFinished: () => void
  let rejectFinished: (reason?: unknown) => void
  let cancelFn: ReturnType<typeof vi.fn>

  beforeEach(() => {
    el = document.createElement('div')
    finished = new Promise<void>((resolve, reject) => {
      resolveFinished = resolve
      rejectFinished = reject
    })
    cancelFn = vi.fn(() => {
      rejectFinished(new DOMException('Aborted', 'AbortError'))
    })
    animateSpy = vi.fn().mockReturnValue({
      finished,
      cancel: cancelFn,
    })
    el.animate = animateSpy as unknown as typeof el.animate
    document.documentElement.setAttribute('data-animations', 'full')
    document.documentElement.setAttribute('data-exit-animations', 'on')
  })

  afterEach(() => {
    document.documentElement.removeAttribute('data-animations')
    document.documentElement.removeAttribute('data-exit-animations')
    vi.restoreAllMocks()
  })

  it('does not animate unless exit animations are turned on (the default)', async () => {
    document.documentElement.removeAttribute('data-exit-animations')
    await animateOut(el)
    document.documentElement.setAttribute('data-exit-animations', 'off')
    await animateOut(el)
    expect(animateSpy).not.toHaveBeenCalled()
  })

  it('runs default exit keyframes at normal duration with ease-in under full', async () => {
    const done = animateOut(el)
    expect(animateSpy).toHaveBeenCalledWith(
      DEFAULT_EXIT_KEYFRAMES,
      expect.objectContaining({
        duration: Motion.duration.normal,
        easing: Motion.ease.in,
        fill: 'forwards',
      })
    )
    resolveFinished()
    await done
  })

  it('resolves immediately and does not animate under off', async () => {
    document.documentElement.setAttribute('data-animations', 'off')
    await animateOut(el)
    expect(animateSpy).not.toHaveBeenCalled()
  })

  it('fades opacity only at fast duration under reduced', async () => {
    document.documentElement.setAttribute('data-animations', 'reduced')
    const done = animateOut(el)
    expect(animateSpy).toHaveBeenCalledWith(
      [{ opacity: 1 }, { opacity: 0 }],
      expect.objectContaining({ duration: Motion.duration.fast })
    )
    resolveFinished()
    await done
  })

  it('resolves when the animation is cancelled (does not hang)', async () => {
    const done = animateOut(el)
    expect(animateSpy).toHaveBeenCalled()
    cancelFn()
    await expect(done).resolves.toBeUndefined()
  })

  it('accepts custom keyframes', async () => {
    const frames: Keyframe[] = [{ opacity: 1 }, { opacity: 0 }]
    const done = animateOut(el, frames)
    expect(animateSpy).toHaveBeenCalledWith(frames, expect.any(Object))
    resolveFinished()
    await done
  })

  it('resolves immediately when el is null', async () => {
    await expect(animateOut(null)).resolves.toBeUndefined()
  })
})

describe('prefersOsReducedMotion', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('reads prefers-reduced-motion from matchMedia', () => {
    const matchMedia = vi.fn().mockReturnValue({ matches: true })
    vi.stubGlobal('window', { matchMedia })
    expect(prefersOsReducedMotion()).toBe(true)
    expect(matchMedia).toHaveBeenCalledWith('(prefers-reduced-motion: reduce)')
  })
})

describe('exit animations setting', () => {
  afterEach(() => document.documentElement.removeAttribute('data-exit-animations'))

  it('is off by default', () => {
    expect(exitAnimationsEnabled()).toBe(false)
  })

  it('writes data-exit-animations from the setting', () => {
    applyExitAnimations(true)
    expect(document.documentElement.getAttribute('data-exit-animations')).toBe('on')
    expect(exitAnimationsEnabled()).toBe(true)
    applyExitAnimations(false)
    expect(document.documentElement.getAttribute('data-exit-animations')).toBe('off')
    applyExitAnimations(undefined)
    expect(exitAnimationsEnabled()).toBe(false)
  })
})
