import { describe, it, expect, vi, afterEach } from 'vitest'
import { prefersReducedMotion, SLIDE_EASE, SLIDE_MS, slidePages } from '../slide.ts'

describe('slide', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('matches the option-stepper timing', () => {
    expect(SLIDE_MS).toBe(260)
    expect(SLIDE_EASE).toBe('cubic-bezier(0.22, 1, 0.36, 1)')
  })

  it('reads prefers-reduced-motion from matchMedia', () => {
    const matchMedia = vi.fn().mockReturnValue({ matches: true })
    vi.stubGlobal('window', { matchMedia })
    expect(prefersReducedMotion()).toBe(true)
    expect(matchMedia).toHaveBeenCalledWith('(prefers-reduced-motion: reduce)')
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
})
