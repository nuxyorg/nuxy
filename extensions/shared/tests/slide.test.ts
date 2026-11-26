// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { prefersReducedMotion, SLIDE_EASE, SLIDE_MS, slidePages } from '../slide.ts'
import { Motion } from '../motion.ts'

describe('slide', () => {
  beforeEach(() => {
    document.documentElement.setAttribute('data-animations', 'full')
  })

  afterEach(() => {
    document.documentElement.removeAttribute('data-animations')
    vi.restoreAllMocks()
  })

  it('uses moderate duration and ease-out tokens', () => {
    expect(SLIDE_MS).toBe(Motion.duration.moderate)
    expect(SLIDE_MS).toBe(200)
    expect(SLIDE_EASE).toBe(Motion.ease.out)
  })

  it('prefersReducedMotion is true only when effective mode is off', () => {
    document.documentElement.setAttribute('data-animations', 'full')
    expect(prefersReducedMotion()).toBe(false)
    document.documentElement.setAttribute('data-animations', 'reduced')
    expect(prefersReducedMotion()).toBe(false)
    document.documentElement.setAttribute('data-animations', 'off')
    expect(prefersReducedMotion()).toBe(true)
  })

  it('slides the current page in and the leaving page out vertically', () => {
    const current = { animate: vi.fn() }
    const leaving = { animate: vi.fn() }
    slidePages(current as unknown as HTMLElement, leaving as unknown as HTMLElement, 1)
    expect(current.animate).toHaveBeenCalledWith(
      [
        { transform: 'translateY(40%)', opacity: 0, filter: 'blur(2px)' },
        { transform: 'translateY(0)', opacity: 1, filter: 'blur(0)' },
      ],
      { duration: SLIDE_MS, easing: SLIDE_EASE }
    )
    expect(leaving.animate).toHaveBeenCalledWith(
      [
        { transform: 'translateY(0)', opacity: 1, filter: 'blur(0)' },
        { transform: 'translateY(-40%)', opacity: 0, filter: 'blur(2px)' },
      ],
      { duration: SLIDE_MS, easing: SLIDE_EASE }
    )
  })

  it('reverses the axis when navigating up the list', () => {
    const current = { animate: vi.fn() }
    slidePages(current as unknown as HTMLElement, null, -1)
    expect(current.animate).toHaveBeenCalledWith(
      [
        { transform: 'translateY(-40%)', opacity: 0, filter: 'blur(2px)' },
        { transform: 'translateY(0)', opacity: 1, filter: 'blur(0)' },
      ],
      { duration: SLIDE_MS, easing: SLIDE_EASE }
    )
  })

  it('skips null pages', () => {
    expect(() => slidePages(null, null, 1)).not.toThrow()
  })

  it('fades without transform under reduced mode', () => {
    document.documentElement.setAttribute('data-animations', 'reduced')
    const current = { animate: vi.fn() }
    slidePages(current as unknown as HTMLElement, null, 1)
    expect(current.animate).toHaveBeenCalledWith(
      [{ opacity: 0 }, { opacity: 1 }],
      expect.objectContaining({ duration: Motion.duration.fast })
    )
  })

  it('no-ops under off mode', () => {
    document.documentElement.setAttribute('data-animations', 'off')
    const current = { animate: vi.fn() }
    slidePages(current as unknown as HTMLElement, null, 1)
    expect(current.animate).not.toHaveBeenCalled()
  })
})
