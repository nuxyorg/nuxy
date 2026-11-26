// @vitest-environment happy-dom

import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import {
  trackIndicatorResize,
  computeListIndicatorPosition,
  computeGridIndicatorPosition,
  createListIndicatorState,
  listIndicatorStyleForTarget,
  resolveActiveItem,
  resolveGridIndicatorTarget,
  resetListIndicatorElement,
  resetGridIndicatorElement,
  updateListIndicatorElement,
  updateGridIndicatorElement,
  INDICATOR_SLIDE_MS,
} from './list-indicator.ts'
import { Motion, INDICATOR_SLIDE_MS as MotionIndicatorMs } from '../../../shared/motion'
import {
  installFakeResizeObserver,
  type FakeResizeObserver,
} from './fake-resize-observer.test-util.ts'

afterEach(() => {
  document.body.replaceChildren()
})

describe('list-indicator', () => {
  it('shares INDICATOR_SLIDE_MS with Motion.duration.normal', () => {
    expect(INDICATOR_SLIDE_MS).toBe(Motion.duration.normal)
    expect(INDICATOR_SLIDE_MS).toBe(MotionIndicatorMs)
  })

  it('computes translateY + height (CSS transitions both via --motion-transform-duration)', () => {
    const target = document.createElement('div')
    Object.defineProperty(target, 'offsetTop', { value: 24 })
    Object.defineProperty(target, 'offsetHeight', { value: 38 })

    expect(computeListIndicatorPosition(target)).toEqual({
      transform: 'translateY(24px)',
      height: '38px',
    })
  })

  it('returns hidden style when target is null', () => {
    expect(listIndicatorStyleForTarget(null)).toEqual({
      transform: '',
      height: '',
      visible: false,
    })
  })

  it('resolves the active item by selector and index', () => {
    const container = document.createElement('div')
    const first = document.createElement('nuxy-list-item')
    const second = document.createElement('nuxy-list-item')
    container.append(first, second)

    expect(resolveActiveItem(container, 1, 'nuxy-list-item')).toBe(second)
    expect(resolveActiveItem(container, -1, 'nuxy-list-item')).toBeNull()
    expect(resolveActiveItem(container, 5, 'nuxy-list-item')).toBeNull()
  })

  it('shows and positions the indicator element', () => {
    const indicator = document.createElement('div')
    const target = document.createElement('div')
    Object.defineProperty(target, 'offsetTop', { value: 12 })
    Object.defineProperty(target, 'offsetHeight', { value: 20 })

    const next = updateListIndicatorElement(indicator, target, createListIndicatorState())

    expect(indicator.classList.contains('visible')).toBe(true)
    expect(indicator.style.transform).toBe('translateY(12px)')
    expect(indicator.style.height).toBe('20px')
    expect(next.wasHidden).toBe(false)
  })

  /** Records the inline transition at the forced reflow that commits a snap. */
  const watchSnap = (indicator: HTMLElement) => {
    const snaps: string[] = []
    Object.defineProperty(indicator, 'offsetHeight', {
      configurable: true,
      get: () => {
        snaps.push(`${indicator.style.transition}|${indicator.style.height}`)
        return 0
      },
    })
    return snaps
  }

  const sizedTarget = (top: number, height: number) => {
    const target = document.createElement('div')
    Object.defineProperty(target, 'offsetTop', { value: top })
    Object.defineProperty(target, 'offsetHeight', { value: height })
    return target
  }

  it('follows a resize without a transition (each resize would restart it and lag)', () => {
    const indicator = document.createElement('div')
    const snaps = watchSnap(indicator)

    updateListIndicatorElement(
      indicator,
      sizedTarget(0, 44),
      { wasHidden: false },
      { resize: true }
    )

    expect(snaps).toEqual(['none|44px'])
    expect(indicator.style.transition).toBe('')
  })

  it('keeps animating a resize that lands while a navigation slide is running', () => {
    const indicator = document.createElement('div')
    const state = updateListIndicatorElement(indicator, sizedTarget(0, 30), { wasHidden: false })
    const snaps = watchSnap(indicator)

    updateListIndicatorElement(indicator, sizedTarget(30, 44), state, { resize: true })

    expect(snaps).toEqual([])
    expect(indicator.style.height).toBe('44px')
  })

  it('grid indicator follows a resize without a transition', () => {
    const indicator = document.createElement('div')
    const snaps = watchSnap(indicator)
    const target = sizedTarget(0, 64)
    Object.defineProperty(target, 'offsetLeft', { value: 0 })
    Object.defineProperty(target, 'offsetWidth', { value: 40 })

    updateGridIndicatorElement(indicator, target, { wasHidden: false }, { resize: true })

    expect(snaps).toEqual(['none|64px'])
  })

  it('hides and resets the indicator when target is null', () => {
    const indicator = document.createElement('div')
    indicator.classList.add('visible')
    indicator.style.transform = 'translateY(8px)'
    indicator.style.height = '16px'

    const next = updateListIndicatorElement(indicator, null, { wasHidden: false })

    expect(indicator.classList.contains('visible')).toBe(false)
    expect(indicator.style.transform).toBe('translateY(0px)')
    expect(indicator.style.height).toBe('0px')
    expect(next.wasHidden).toBe(true)
  })

  it('resetListIndicatorElement clears inline position styles', () => {
    const indicator = document.createElement('div')
    indicator.style.transform = 'translateY(40px)'
    indicator.style.height = '32px'

    resetListIndicatorElement(indicator)

    expect(indicator.style.transform).toBe('translateY(0px)')
    expect(indicator.style.height).toBe('0px')
  })
})

describe('grid indicator', () => {
  it('computes translate + size box (CSS transitions transform/width/height together)', () => {
    const target = document.createElement('div')
    Object.defineProperty(target, 'offsetLeft', { value: 80 })
    Object.defineProperty(target, 'offsetTop', { value: 24 })
    Object.defineProperty(target, 'offsetWidth', { value: 40 })
    Object.defineProperty(target, 'offsetHeight', { value: 38 })

    expect(computeGridIndicatorPosition(target)).toEqual({
      transform: 'translate(80px, 24px)',
      width: '40px',
      height: '38px',
    })
  })

  it('shows and positions the indicator element on both axes', () => {
    const indicator = document.createElement('div')
    const target = document.createElement('div')
    Object.defineProperty(target, 'offsetLeft', { value: 40 })
    Object.defineProperty(target, 'offsetTop', { value: 12 })
    Object.defineProperty(target, 'offsetWidth', { value: 40 })
    Object.defineProperty(target, 'offsetHeight', { value: 20 })

    const next = updateGridIndicatorElement(indicator, target, createListIndicatorState())

    expect(indicator.classList.contains('visible')).toBe(true)
    expect(indicator.style.transform).toBe('translate(40px, 12px)')
    expect(indicator.style.width).toBe('40px')
    expect(indicator.style.height).toBe('20px')
    expect(next.wasHidden).toBe(false)
  })

  it('hides and resets the indicator when target is null', () => {
    const indicator = document.createElement('div')
    indicator.classList.add('visible')
    indicator.style.transform = 'translate(8px, 8px)'
    indicator.style.width = '16px'
    indicator.style.height = '16px'

    const next = updateGridIndicatorElement(indicator, null, { wasHidden: false })

    expect(indicator.classList.contains('visible')).toBe(false)
    expect(indicator.style.transform).toBe('translate(0px, 0px)')
    expect(indicator.style.width).toBe('0px')
    expect(indicator.style.height).toBe('0px')
    expect(next.wasHidden).toBe(true)
  })

  it('resetGridIndicatorElement clears inline position styles', () => {
    const indicator = document.createElement('div')
    indicator.style.transform = 'translate(40px, 40px)'
    indicator.style.width = '32px'
    indicator.style.height = '32px'

    resetGridIndicatorElement(indicator)

    expect(indicator.style.transform).toBe('translate(0px, 0px)')
    expect(indicator.style.width).toBe('0px')
    expect(indicator.style.height).toBe('0px')
  })

  it('resolveGridIndicatorTarget returns the inner button for nuxy-grid-item hosts', () => {
    const host = document.createElement('nuxy-grid-item')
    const shadow = host.attachShadow({ mode: 'open' })
    const btn = document.createElement('button')
    btn.className = 'nuxy-grid-item'
    Object.defineProperty(btn, 'offsetWidth', { value: 72 })
    shadow.appendChild(btn)

    expect(resolveGridIndicatorTarget(host)).toBe(btn)
  })
})

describe('trackIndicatorResize', () => {
  const originalResizeObserver = globalThis.ResizeObserver
  let observers: FakeResizeObserver[] = []

  beforeEach(() => {
    observers = installFakeResizeObserver()
  })

  afterEach(() => {
    globalThis.ResizeObserver = originalResizeObserver
  })

  it('observes the host and the given targets, and follows target changes', () => {
    const host = document.createElement('div')
    const [a, b, c] = [0, 1, 2].map(() => document.createElement('div'))
    const tracker = trackIndicatorResize(host, () => {})

    tracker.sync([a, b])
    expect([...observers[0].observed]).toEqual([host, a, b])

    tracker.sync([b, c])
    expect([...observers[0].observed]).toEqual([host, b, c])
  })

  it('calls onResize when an observed element changes size', () => {
    const onResize = vi.fn()
    trackIndicatorResize(document.createElement('div'), onResize)
    observers[0].callback([], {} as ResizeObserver)
    expect(onResize).toHaveBeenCalledTimes(1)
  })

  it('disconnects the observer', () => {
    const tracker = trackIndicatorResize(document.createElement('div'), () => {})
    tracker.disconnect()
    expect(observers[0].disconnected).toBe(true)
  })

  it('is a no-op without ResizeObserver', () => {
    globalThis.ResizeObserver = undefined as unknown as typeof ResizeObserver
    const tracker = trackIndicatorResize(document.createElement('div'), () => {})
    expect(() => tracker.sync([document.createElement('div')])).not.toThrow()
    expect(() => tracker.disconnect()).not.toThrow()
  })
})
