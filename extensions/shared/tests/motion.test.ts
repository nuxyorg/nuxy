// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  Motion,
  INDICATOR_SLIDE_MS,
  resolveAnimationsMode,
  getAnimationsMode,
  animate,
  applyAnimationsMode,
  prefersOsReducedMotion,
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
  })

  afterEach(() => {
    document.documentElement.removeAttribute('data-animations')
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
