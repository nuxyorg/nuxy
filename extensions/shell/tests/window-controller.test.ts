// @vitest-environment happy-dom

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { ReactiveControllerHost } from '@nuxyorg/core'
import type { ShellConfig } from '../types.ts'

function makeHost(): ReactiveControllerHost & { requestUpdate: ReturnType<typeof vi.fn> } {
  return {
    addController: vi.fn(),
    removeController: vi.fn(),
    requestUpdate: vi.fn(),
    updateComplete: Promise.resolve(true),
  }
}

const defaultSettings: ShellConfig = {
  windowWidth: 800,
  windowMaxHeight: 600,
  opacity: 1,
}

describe('WindowController', () => {
  let WindowController: typeof import('../controllers/window-controller.ts').WindowController

  beforeEach(async () => {
    vi.resetModules()
    ;({ WindowController } = await import('../controllers/window-controller.ts'))
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('registers itself with the host', () => {
    const host = makeHost()
    new WindowController(host)
    expect(host.addController).toHaveBeenCalledWith(expect.any(Object))
  })

  it('initializes with default position and null size', () => {
    const host = makeHost()
    const ctrl = new WindowController(host)
    expect(ctrl.position).toEqual({ x: expect.any(Number), y: expect.any(Number) })
    expect(ctrl.size).toEqual({ width: null, height: null })
    expect(ctrl.isDraggingState).toBe(false)
  })

  it('snaps the first placement instead of sliding in from 0,0', () => {
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      frames.push(cb)
      return frames.length
    })
    const ctrl = new WindowController(makeHost())
    ctrl.animatePosition({ x: 560, y: 240 })
    expect(ctrl.position).toEqual({ x: 560, y: 240 })
    // Later moves still animate.
    ctrl.animatePosition({ x: 600, y: 240 })
    expect(ctrl.position).toEqual({ x: 560, y: 240 })
    vi.unstubAllGlobals()
  })

  it('snaps when the viewport size changed since the last placement', () => {
    vi.stubGlobal('requestAnimationFrame', () => 1)
    const ctrl = new WindowController(makeHost())
    ctrl.animatePosition({ x: 100, y: 100 })
    const prevW = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: prevW + 1000 })
    try {
      ctrl.animatePosition({ x: 900, y: 300 })
      expect(ctrl.position).toEqual({ x: 900, y: 300 })
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: prevW })
      vi.unstubAllGlobals()
    }
  })

  it('snaps a running width spring with a snapped placement (no wide-then-shrink on open)', () => {
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      frames.push(cb)
      return frames.length
    })
    const ctrl = new WindowController(makeHost())
    // Main screen auto width on first show: width springs 800 → 520, then placement snaps.
    ctrl.animateToWidth(520, 800)
    ctrl.animatePosition({ x: 700, y: 240 })
    expect(ctrl.position).toEqual({ x: 700, y: 240 })
    expect(ctrl.springWidth).toBe(520)
    // Released back to CSS on the next frame at the exact target.
    while (frames.length) frames.shift()!(0)
    expect(ctrl.springWidth).toBeNull()
    vi.unstubAllGlobals()
  })

  it('snapMotionFor: width and position changes inside the window jump instead of springing', () => {
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      frames.push(cb)
      return frames.length
    })
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000)
    const ctrl = new WindowController(makeHost())
    ctrl.setPosition({ x: 560, y: 240 }) // already placed (window shown again)
    ctrl.snapMotionFor(500)
    // Main screen fits its width after a tool was closed on hide.
    ctrl.animateToWidth(520, 800)
    expect(ctrl.springWidth).toBe(520)
    ctrl.animatePosition({ x: 700, y: 240 })
    expect(ctrl.position).toEqual({ x: 700, y: 240 })
    // After the window: animated again.
    while (frames.length) frames.shift()!(0)
    now.mockReturnValue(1600)
    ctrl.animateToWidth(800, 520)
    expect(ctrl.springWidth).toBe(520)
    ctrl.animatePosition({ x: 560, y: 240 })
    expect(ctrl.position).toEqual({ x: 700, y: 240 })
    vi.unstubAllGlobals()
  })

  it('setPosition updates position and calls requestUpdate', () => {
    const host = makeHost()
    const ctrl = new WindowController(host)
    ctrl.setPosition({ x: 100, y: 200 })
    expect(ctrl.position).toEqual({ x: 100, y: 200 })
    expect(host.requestUpdate).toHaveBeenCalledTimes(1)
  })

  it('setSize updates size and calls requestUpdate', () => {
    const host = makeHost()
    const ctrl = new WindowController(host)
    ctrl.setSize({ width: 900, height: 500 })
    expect(ctrl.size).toEqual({ width: 900, height: 500 })
    expect(host.requestUpdate).toHaveBeenCalledTimes(1)
  })

  it('setDragging updates isDraggingState and calls requestUpdate', () => {
    const host = makeHost()
    const ctrl = new WindowController(host)
    ctrl.setDragging(true)
    expect(ctrl.isDraggingState).toBe(true)
    expect(host.requestUpdate).toHaveBeenCalledTimes(1)
  })

  describe('containerStyle', () => {
    it('returns left and top from position', () => {
      const host = makeHost()
      const ctrl = new WindowController(host)
      ctrl.setPosition({ x: 150, y: 250 })
      const style = ctrl.containerStyle(defaultSettings, null, false)
      expect(style.left).toBe('150px')
      expect(style.top).toBe('250px')
    })

    it('uses windowWidth from settings when no manual size', () => {
      const host = makeHost()
      const ctrl = new WindowController(host)
      const style = ctrl.containerStyle({ windowWidth: 700, windowMaxHeight: 600 }, null, false)
      expect(style.width).toBe('700px')
      expect(style.maxWidth).toBe('700px')
    })

    it('uses manual size.width when set', () => {
      const host = makeHost()
      const ctrl = new WindowController(host)
      ctrl.setSize({ width: 1000, height: null })
      const style = ctrl.containerStyle(defaultSettings, null, false)
      expect(style.width).toBe('1000px')
      expect(style.maxWidth).toBe('none')
    })

    it('opens the main screen compact, taller once expanded (list selection or search)', () => {
      const ctrl = new WindowController(makeHost())
      const compact = ctrl.containerStyle(defaultSettings, null, false)
      expect(compact['--shell-home-max-height']).toBe('320px')
      const expanded = ctrl.containerStyle(defaultSettings, null, false, true)
      expect(expanded['--shell-home-max-height']).toBe('520px')
      // A smaller windowMaxHeight still wins.
      const small = ctrl.containerStyle(
        { ...defaultSettings, windowMaxHeight: 400 },
        null,
        false,
        true
      )
      expect(small['--shell-home-max-height']).toBe('400px')
    })

    it('exposes the main screen cap for measuring', () => {
      const ctrl = new WindowController(makeHost())
      expect(ctrl.homeMaxHeight(defaultSettings, false)).toBe(320)
      expect(ctrl.homeMaxHeight(defaultSettings, true)).toBe(520)
      expect(ctrl.homeMaxHeight({ ...defaultSettings, windowMaxHeight: 400 }, true)).toBe(400)
    })

    it('does not cap the height with a tool open, a manual height, or a running height spring', () => {
      const ctrl = new WindowController(makeHost())
      expect(ctrl.containerStyle(defaultSettings, 'calc', false)['--shell-home-max-height']).toBe(
        'none'
      )
      ctrl.setSize({ width: null, height: 700 })
      expect(ctrl.containerStyle(defaultSettings, null, false)['--shell-home-max-height']).toBe(
        'none'
      )
      ctrl.setSize({ width: null, height: null })
      vi.stubGlobal('requestAnimationFrame', () => 1)
      ctrl.animateToHeight(480, 600)
      expect(ctrl.containerStyle(defaultSettings, null, false)['--shell-home-max-height']).toBe(
        'none'
      )
      vi.unstubAllGlobals()
    })

    it('sets height to windowMaxHeight when activeTool is set', () => {
      const host = makeHost()
      const ctrl = new WindowController(host)
      const style = ctrl.containerStyle({ windowMaxHeight: 600 }, 'calc', false)
      expect(style.height).toBe('600px')
    })

    it('sets height to undefined when no activeTool and no manual size', () => {
      const host = makeHost()
      const ctrl = new WindowController(host)
      const style = ctrl.containerStyle(defaultSettings, null, false)
      expect(style.height).toBeUndefined()
    })

    it('uses manual size.height when set', () => {
      const host = makeHost()
      const ctrl = new WindowController(host)
      ctrl.setSize({ width: null, height: 400 })
      const style = ctrl.containerStyle(defaultSettings, null, false)
      expect(style.height).toBe('400px')
    })

    it('sets opacity from settings', () => {
      const host = makeHost()
      const ctrl = new WindowController(host)
      const style = ctrl.containerStyle({ opacity: 0.8 }, null, false)
      expect(style.opacity).toBe('0.8')
    })

    it('sets transition to none during dragging', () => {
      const host = makeHost()
      const ctrl = new WindowController(host)
      ctrl.setDragging(true)
      const style = ctrl.containerStyle(defaultSettings, null, false)
      expect(style.transition).toBe('none')
    })

    it('sets transition to none during initial load', () => {
      const host = makeHost()
      const ctrl = new WindowController(host)
      const style = ctrl.containerStyle(defaultSettings, null, true)
      expect(style.transition).toBe('none')
    })

    it('sets transition to spring animation when not dragging', () => {
      const host = makeHost()
      const ctrl = new WindowController(host)
      const style = ctrl.containerStyle(defaultSettings, null, false)
      expect(style.transition).toContain('cubic-bezier')
    })

    it('uses motion-token durations (moderate) for size and shadow CSS transitions', () => {
      const host = makeHost()
      const ctrl = new WindowController(host)
      const style = ctrl.containerStyle(defaultSettings, null, false)
      expect(style.transition).toMatch(/width 200ms/)
      expect(style.transition).toMatch(/max-height 200ms/)
      expect(style.transition).toMatch(/box-shadow 200ms/)
      expect(style.transition).not.toMatch(/2500ms/)
      expect(style.transition).not.toMatch(/350ms/)
    })
  })

  describe('animations mode snap', () => {
    afterEach(() => {
      document.documentElement.removeAttribute('data-animations')
    })

    it('snaps height/width/position when data-animations is not full', () => {
      document.documentElement.setAttribute('data-animations', 'reduced')
      const frames: FrameRequestCallback[] = []
      vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
        frames.push(cb)
        return frames.length
      })
      const ctrl = new WindowController(makeHost())
      ctrl.setPosition({ x: 100, y: 100 })
      const onComplete = vi.fn()
      ctrl.animateToHeight(480, 320, onComplete)
      expect(ctrl.springHeight).toBeNull()
      expect(ctrl.isAnimatingHeight).toBe(false)
      expect(onComplete).toHaveBeenCalledTimes(1)

      ctrl.animateToWidth(360, 800)
      expect(ctrl.springWidth).toBe(360)
      while (frames.length) frames.shift()!(0)
      expect(ctrl.springWidth).toBeNull()

      ctrl.animatePosition({ x: 200, y: 150 })
      expect(ctrl.position).toEqual({ x: 200, y: 150 })
      vi.unstubAllGlobals()
    })

    it('snaps when data-animations is off', () => {
      document.documentElement.setAttribute('data-animations', 'off')
      const ctrl = new WindowController(makeHost())
      ctrl.setPosition({ x: 10, y: 10 })
      ctrl.animatePosition({ x: 50, y: 60 })
      expect(ctrl.position).toEqual({ x: 50, y: 60 })
    })
  })

  describe('handleDragMouseDown', () => {
    function makeContainer(): HTMLElement {
      const el = document.createElement('div')
      vi.spyOn(el, 'offsetWidth', 'get').mockReturnValue(400)
      vi.spyOn(el, 'offsetHeight', 'get').mockReturnValue(300)
      return el
    }

    it('reads container offsetWidth/offsetHeight only once per drag, not on every mousemove', () => {
      const host = makeHost()
      const ctrl = new WindowController(host)
      const container = makeContainer()
      const widthSpy = vi.spyOn(container, 'offsetWidth', 'get')
      const heightSpy = vi.spyOn(container, 'offsetHeight', 'get')

      const mouseDown = new MouseEvent('mousedown', { button: 0, clientX: 10, clientY: 10 })
      ctrl.handleDragMouseDown(mouseDown, container)

      expect(widthSpy).toHaveBeenCalledTimes(1)
      expect(heightSpy).toHaveBeenCalledTimes(1)

      for (let i = 0; i < 20; i++) {
        window.dispatchEvent(new MouseEvent('mousemove', { clientX: 10 + i, clientY: 10 + i }))
      }

      // Re-reading offsetWidth/offsetHeight inside the mousemove handler forces a
      // synchronous layout on every drag event (since the previous iteration just
      // wrote style.left/top) — this caused the reported "jumpy" dragging.
      expect(widthSpy).toHaveBeenCalledTimes(1)
      expect(heightSpy).toHaveBeenCalledTimes(1)

      window.dispatchEvent(new MouseEvent('mouseup'))
    })

    it('updates container position and clamps to viewport while dragging', () => {
      const host = makeHost()
      const ctrl = new WindowController(host)
      const container = makeContainer()
      ctrl.setPosition({ x: 50, y: 50 })

      const mouseDown = new MouseEvent('mousedown', { button: 0, clientX: 100, clientY: 100 })
      ctrl.handleDragMouseDown(mouseDown, container)

      window.dispatchEvent(new MouseEvent('mousemove', { clientX: 130, clientY: 140 }))
      expect(ctrl.position).toEqual({ x: 80, y: 90 })
      expect(container.style.left).toBe('80px')
      expect(container.style.top).toBe('90px')

      window.dispatchEvent(new MouseEvent('mouseup'))

      // mousemove after mouseup should be ignored
      window.dispatchEvent(new MouseEvent('mousemove', { clientX: 200, clientY: 200 }))
      expect(ctrl.position).toEqual({ x: 80, y: 90 })
    })
  })
})

describe('WindowController tool size', () => {
  let WindowController: typeof import('../controllers/window-controller.ts').WindowController

  beforeEach(async () => {
    vi.resetModules()
    ;({ WindowController } = await import('../controllers/window-controller.ts'))
  })

  it('sizes the container to the tool size while a tool is active', () => {
    const ctrl = new WindowController(makeHost())
    ctrl.setToolSize({ width: 420, height: 260 })
    const style = ctrl.containerStyle(defaultSettings, 'com.nuxy.power', false)
    expect(style.width).toBe('420px')
    expect(style.maxWidth).toBe('none')
    expect(style.height).toBe('260px')
  })

  it('a manual resize wins over the tool size', () => {
    const ctrl = new WindowController(makeHost())
    ctrl.setToolSize({ width: 420, height: 260 })
    ctrl.setSize({ width: 900, height: 500 })
    const style = ctrl.containerStyle(defaultSettings, 'com.nuxy.power', false)
    expect(style.width).toBe('900px')
    expect(style.height).toBe('500px')
  })

  it('effectiveSize merges manual and tool sizes', () => {
    const ctrl = new WindowController(makeHost())
    expect(ctrl.effectiveSize).toEqual({ width: null, height: null })
    ctrl.setToolSize({ width: 420, height: null })
    expect(ctrl.effectiveSize).toEqual({ width: 420, height: null })
    ctrl.setToolSize(null)
    expect(ctrl.toolSize).toBeNull()
    const style = ctrl.containerStyle(defaultSettings, null, false)
    expect(style.width).toBe('800px')
  })

  it('cancelHeightAnimation drops the spring height', () => {
    const ctrl = new WindowController(makeHost())
    vi.stubGlobal('requestAnimationFrame', () => 1)
    ctrl.animateToHeight(300, 600)
    expect(ctrl.springHeight).toBe(600)
    ctrl.cancelHeightAnimation()
    expect(ctrl.springHeight).toBeNull()
    expect(ctrl.isAnimatingHeight).toBe(false)
    vi.unstubAllGlobals()
  })

  it('animateToHeight renders the start height right away (no one-frame flash)', () => {
    const host = makeHost()
    const ctrl = new WindowController(host)
    vi.stubGlobal('requestAnimationFrame', () => 1)
    host.requestUpdate.mockClear()
    ctrl.animateToHeight(600, 350)
    expect(ctrl.springHeight).toBe(350)
    expect(host.requestUpdate).toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('width spring and position spring stay in lockstep (center fixed every frame)', () => {
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      frames.push(cb)
      return frames.length
    })
    const ctrl = new WindowController(makeHost())
    const dw = 1920
    ctrl.setPosition({ x: (dw - 800) / 2, y: 100 })
    ctrl.animateToWidth(360, 800)
    ctrl.animatePosition({ x: (dw - 360) / 2, y: 100 })
    let maxOff = 0
    for (let i = 0; i < 120 && frames.length; i++) {
      frames.shift()!(0)
      const w = ctrl.springWidth ?? 360
      maxOff = Math.max(maxOff, Math.abs(ctrl.position.x + w / 2 - dw / 2))
    }
    expect(ctrl.springWidth).toBeNull()
    expect(ctrl.position.x).toBe((dw - 360) / 2)
    expect(maxOff).toBeLessThanOrEqual(1)
    vi.unstubAllGlobals()
  })

  it('while the width spring runs, width comes from it and is not CSS-transitioned', () => {
    vi.stubGlobal('requestAnimationFrame', () => 1)
    const ctrl = new WindowController(makeHost())
    ctrl.animateToWidth(360, 800)
    const style = ctrl.containerStyle(defaultSettings, 'com.nuxy.power', false)
    expect(style.width).toBe('800px')
    expect(style.maxWidth).toBe('none')
    expect(style.transition).not.toMatch(/(^|, )width /)
    expect(style.transition).not.toMatch(/max-width/)
    vi.unstubAllGlobals()
  })

  it('holdWidth pins the current width until a spring takes over', () => {
    vi.stubGlobal('requestAnimationFrame', () => 1)
    const ctrl = new WindowController(makeHost())
    ctrl.holdWidth(363)
    expect(ctrl.containerStyle(defaultSettings, null, false).width).toBe('363px')
    ctrl.animateToWidth(800, 0)
    expect(ctrl.springWidth).toBe(363)
    vi.unstubAllGlobals()
  })

  it('holdWidth keeps a running width spring (velocity) so a mid-flight reversal stays in sync', () => {
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      frames.push(cb)
      return frames.length
    })
    const ctrl = new WindowController(makeHost())
    const dw = 1920
    ctrl.setPosition({ x: (dw - 800) / 2, y: 100 })
    ctrl.animateToWidth(360, 800)
    ctrl.animatePosition({ x: (dw - 360) / 2, y: 100 })
    for (let i = 0; i < 4; i++) frames.shift()!(0)
    // Reverse mid-flight, as returnToShell does: hold, then retarget both in one frame.
    ctrl.holdWidth(ctrl.springWidth!)
    ctrl.animateToWidth(800, 0)
    ctrl.animatePosition({ x: (dw - 800) / 2, y: 100 })
    let maxOff = 0
    for (let i = 0; i < 120 && frames.length; i++) {
      frames.shift()!(0)
      const w = ctrl.springWidth ?? 800
      maxOff = Math.max(maxOff, Math.abs(ctrl.position.x + w / 2 - dw / 2))
    }
    expect(maxOff).toBeLessThanOrEqual(1)
    vi.unstubAllGlobals()
  })

  it('hands width back to CSS only after a frame at the exact target (no tiny CSS transition)', () => {
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      frames.push(cb)
      return frames.length
    })
    const ctrl = new WindowController(makeHost())
    ctrl.animateToWidth(800, 363)
    const seen: Array<number | null> = []
    for (let i = 0; i < 200 && frames.length; i++) {
      frames.shift()!(0)
      seen.push(ctrl.springWidth)
    }
    const lastSpring = seen.filter((w) => w !== null).at(-1)
    expect(lastSpring).toBe(800)
    // The frame before release already showed 800 with the spring transition list.
    const releaseIdx = seen.indexOf(null)
    expect(seen[releaseIdx - 1]).toBe(800)
    vi.unstubAllGlobals()
  })
})
