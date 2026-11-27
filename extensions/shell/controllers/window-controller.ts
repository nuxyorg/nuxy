import type { ReactiveController, ReactiveControllerHost } from '@nuxyorg/core'
import { getAnimationsMode, Motion } from '../../shared/motion.ts'
import { GEOMETRY_SPRING, tickSpring, type Spring1D } from '../../shared/spring.ts'
import type { Position, Size, ShellConfig } from '../types.ts'

function getZoom(): number {
  try {
    if (typeof document === 'undefined') return 1
    const z = document.documentElement.style.zoom
    if (!z) return 1
    if (z.endsWith('%')) return parseFloat(z) / 100
    return parseFloat(z) || 1
  } catch {
    return 1
  }
}

// Height uses the JS spring below (~200–250ms). Width/max-height share this CSS duration so
// settings changes feel as snappy as tool open/close.
const SIZE_TRANSITION_MS = Motion.duration.moderate
const SHADOW_TRANSITION_MS = Motion.duration.moderate
const EASE_OUT = Motion.ease.out
const STATIC_TRANSITION = `width ${SIZE_TRANSITION_MS}ms ${EASE_OUT}, max-width ${SIZE_TRANSITION_MS}ms ${EASE_OUT}, max-height ${SIZE_TRANSITION_MS}ms ${EASE_OUT}, box-shadow ${SHADOW_TRANSITION_MS}ms ${EASE_OUT}`
/** While the JS width spring drives width, CSS must not also transition it. */
const SPRING_WIDTH_TRANSITION = `max-height ${SIZE_TRANSITION_MS}ms ${EASE_OUT}, box-shadow ${SHADOW_TRANSITION_MS}ms ${EASE_OUT}`

/**
 * Main screen (no tool) height caps, below windowMaxHeight: it opens compact and grows
 * once the selection moves into the list or a non-empty query is typed (search mode);
 * the results panel scrolls past the cap. Applied to the inner wrapper via
 * `--shell-home-max-height`, not the container's max-height, so returning from a tool
 * measures and centers on the final height at once. The switch between the two is
 * animated by the height + position springs (stays centered).
 */
const HOME_COMPACT_MAX_HEIGHT = 320
const HOME_EXPANDED_MAX_HEIGHT = 520

/** @deprecated Use SIZE_TRANSITION_MS — kept for any external importers */
export const TRANSITION_DURATION_MS = SIZE_TRANSITION_MS

// Near-critically damped (≤~2% overshoot, ~200–250ms). Height/width/x/y share params so
// x = (display − width) / 2 stays centered every frame when width + position start together.
const HEIGHT_SPRING = GEOMETRY_SPRING
const POSITION_SPRING = GEOMETRY_SPRING
const WIDTH_SPRING = POSITION_SPRING

function motionFull(): boolean {
  return getAnimationsMode() === 'full'
}

export class WindowController implements ReactiveController {
  private _position: Position
  private _size: Size = { width: null, height: null }
  /** Size requested by the active tool (`behavior.windowSize`); manual resize wins. */
  private _toolSize: Size | null = null
  private _isDraggingState = false
  private _isDragging = false
  hasDragged = false

  // Height spring
  private _springHeight: number | null = null
  private _heightSpring: Spring1D | null = null
  private _restingHeight: number | null = null
  private _onHeightComplete: (() => void) | null = null

  // Width spring (tool auto-size); position-synced, see WIDTH_SPRING
  private _springWidth: number | null = null
  private _widthSpring: Spring1D | null = null

  // Position spring
  private _posSpring: { x: Spring1D; y: Spring1D } | null = null
  /** Viewport size at the last placement; null until the first one. */
  private _placedViewport: { w: number; h: number } | null = null
  /** `performance.now()` until which width/position changes jump (see `snapMotionFor`). */
  private _snapUntil = 0

  // Shared rAF handle
  private _rafHandle: number | null = null

  get position(): Position {
    return this._position
  }
  /**
   * Where the window is headed vertically (a running position spring's target), or null
   * while there is no settled placement to keep (first placement, viewport resized, opening).
   */
  get placedTargetY(): number | null {
    if (!this._hasValidPlacement() || this._isSnapping()) return null
    return this._posSpring?.y.target ?? this._position.y
  }
  get size(): Size {
    return this._size
  }
  get toolSize(): Size | null {
    return this._toolSize
  }
  /** Manual size, falling back to the active tool's requested size. */
  get effectiveSize(): Size {
    return {
      width: this._size.width ?? this._toolSize?.width ?? null,
      height: this._size.height ?? this._toolSize?.height ?? null,
    }
  }
  get isDraggingState(): boolean {
    return this._isDraggingState
  }
  get restingHeight(): number | null {
    return this._restingHeight
  }
  get isAnimatingHeight(): boolean {
    return this._heightSpring !== null
  }
  get springHeight(): number | null {
    return this._springHeight
  }
  /** Where a running height spring is heading — what positioning must center on. */
  get springHeightTarget(): number | null {
    return this._heightSpring ? this._heightSpring.target : null
  }
  get springWidth(): number | null {
    return this._springWidth
  }

  recordRestingHeight(h: number): void {
    this._restingHeight = h
  }

  animateToHeight(toH: number | null, fromH: number, onComplete?: () => void): void {
    const target = toH ?? this._restingHeight ?? fromH
    const prevComplete = this._onHeightComplete
    const finish = () => {
      prevComplete?.()
      onComplete?.()
    }

    // reduced/off: snap — no transform-style geometry motion.
    if (!motionFull()) {
      this._heightSpring = null
      this._springHeight = null
      this._onHeightComplete = null
      finish()
      this.host.requestUpdate()
      return
    }

    const startValue = this._heightSpring?.value ?? fromH
    const startVelocity = this._heightSpring?.velocity ?? 0

    this._heightSpring = { value: startValue, velocity: startVelocity, target }
    this._onHeightComplete = finish
    this._springHeight = Math.round(startValue)
    // Render the start height in this frame; otherwise the container paints its
    // static height for one frame before the first spring tick.
    this.host.requestUpdate()
    this._startTick()
  }

  /** Stops an in-flight height spring; the container falls back to its static height. */
  cancelHeightAnimation(): void {
    if (!this._heightSpring) return
    this._heightSpring = null
    this._springHeight = null
    this._onHeightComplete = null
    this.host.requestUpdate()
  }

  /**
   * Springs the container width from its current (or `fromW`) value to `toW`.
   * Start it in the same frame as `animatePosition` to keep the window anchored.
   */
  animateToWidth(toW: number, fromW: number): void {
    if (!motionFull()) {
      this._widthSpring = { value: toW, velocity: 0, target: toW }
      this._springWidth = Math.round(toW)
      this.host.requestUpdate()
      this._startTick()
      return
    }
    const startValue = this._widthSpring?.value ?? fromW
    const startVelocity = this._widthSpring?.velocity ?? 0
    this._widthSpring = { value: startValue, velocity: startVelocity, target: toW }
    this._springWidth = Math.round(startValue)
    if (this._isSnapping()) this._snapWidthSpring()
    this.host.requestUpdate()
    this._startTick()
  }

  /**
   * For `ms`, width and position changes jump to their targets instead of springing.
   * Used while the window opens: the panel must appear at its final size and place.
   */
  snapMotionFor(ms: number): void {
    this._snapUntil = performance.now() + ms
  }

  private _isSnapping(): boolean {
    return performance.now() < this._snapUntil
  }

  /** False before the first placement and after the viewport resized (window shown fullscreen). */
  private _hasValidPlacement(): boolean {
    const vp = this._placedViewport
    return !!vp && vp.w === window.innerWidth && vp.h === window.innerHeight
  }

  /**
   * Jumps a running width spring to its target. The spring stays alive for one tick so
   * `_tick` releases width back to CSS at the exact target (no CSS width transition).
   */
  private _snapWidthSpring(): void {
    const s = this._widthSpring
    if (!s) return
    s.value = s.target
    s.velocity = 0
    this._springWidth = Math.round(s.target)
    this._startTick()
  }

  /**
   * Pins the width (no motion) until `animateToWidth` or `cancelWidthAnimation`.
   * A running spring is left as is: `animateToWidth` retargets it with its velocity,
   * matching the position spring, so a mid-flight reversal stays anchored.
   */
  holdWidth(w: number): void {
    if (this._widthSpring) return
    this._widthSpring = { value: w, velocity: 0, target: w }
    this._springWidth = Math.round(w)
    this.host.requestUpdate()
  }

  cancelWidthAnimation(): void {
    if (!this._widthSpring) return
    this._widthSpring = null
    this._springWidth = null
    this.host.requestUpdate()
  }

  animatePosition(pos: Position): void {
    // The first placement (position is still the 0,0 placeholder) and placements after
    // the viewport resized (e.g. the window just became fullscreen or moved displays)
    // have no meaningful start point: animating would slide in from the top-left.
    // A width spring started in the same frame (main screen auto width) snaps too —
    // otherwise the panel is placed for the final width but opens wide and shrinks.
    // reduced/off also snaps (no geometry motion).
    if (!this._hasValidPlacement() || this._isSnapping() || !motionFull()) {
      this._snapWidthSpring()
      this.setPosition(pos)
      return
    }
    const startX = this._posSpring?.x.value ?? this._position.x
    const startY = this._posSpring?.y.value ?? this._position.y
    const velX = this._posSpring?.x.velocity ?? 0
    const velY = this._posSpring?.y.velocity ?? 0

    this._posSpring = {
      x: { value: startX, velocity: velX, target: pos.x },
      y: { value: startY, velocity: velY, target: pos.y },
    }
    this._startTick()
  }

  private _startTick(): void {
    if (this._rafHandle !== null) return
    this._rafHandle = requestAnimationFrame(() => this._tick())
  }

  private _tick(): void {
    let moving = false

    if (this._heightSpring) {
      const still = tickSpring(this._heightSpring, HEIGHT_SPRING.stiffness, HEIGHT_SPRING.damping)
      if (still) {
        this._springHeight = Math.round(this._heightSpring.value)
        moving = true
      } else {
        this._heightSpring = null
        this._springHeight = null
        const cb = this._onHeightComplete
        this._onHeightComplete = null
        cb?.()
      }
    }

    if (this._widthSpring) {
      const target = Math.round(this._widthSpring.target)
      const still = tickSpring(this._widthSpring, WIDTH_SPRING.stiffness, WIDTH_SPRING.damping)
      if (still) {
        this._springWidth = Math.round(this._widthSpring.value)
        moving = true
      } else if (this._springWidth !== target) {
        // Settle on the exact target for one frame before handing width back to CSS.
        // Releasing at a rounded value (e.g. 799 → 800) would start a CSS width
        // transition, which also blocks auto-size measurement while it runs.
        this._widthSpring.value = this._widthSpring.target
        this._widthSpring.velocity = 0
        this._springWidth = target
        moving = true
      } else {
        this._widthSpring = null
        this._springWidth = null
      }
    }

    if (this._posSpring) {
      const xMoving = tickSpring(
        this._posSpring.x,
        POSITION_SPRING.stiffness,
        POSITION_SPRING.damping
      )
      const yMoving = tickSpring(
        this._posSpring.y,
        POSITION_SPRING.stiffness,
        POSITION_SPRING.damping
      )
      this._position = {
        x: Math.round(this._posSpring.x.value),
        y: Math.round(this._posSpring.y.value),
      }
      if (xMoving || yMoving) {
        moving = true
      } else {
        this._posSpring = null
      }
    }

    this.host.requestUpdate()

    if (moving) {
      this._rafHandle = requestAnimationFrame(() => this._tick())
    } else {
      this._rafHandle = null
    }
  }

  hostDisconnected(): void {
    if (this._rafHandle !== null) {
      cancelAnimationFrame(this._rafHandle)
      this._rafHandle = null
    }
  }

  constructor(private readonly host: ReactiveControllerHost) {
    // Defer real positioning to SyncController.updatePosition once the overlay viewport is ready.
    this._position = { x: 0, y: 0 }
    host.addController(this)
  }

  setPosition(pos: Position): void {
    this._posSpring = null
    this._position = pos
    this._placedViewport = { w: window.innerWidth, h: window.innerHeight }
    this.host.requestUpdate()
  }

  setSize(size: Size): void {
    this._size = size
    this.host.requestUpdate()
  }

  setToolSize(size: Size | null): void {
    this._toolSize = size
    this.host.requestUpdate()
  }

  setDragging(dragging: boolean): void {
    this._isDraggingState = dragging
    this._isDragging = dragging
    this.host.requestUpdate()
  }

  /** Main screen height cap: compact on open, taller with the selection in the list. */
  homeMaxHeight(settings: ShellConfig, expanded: boolean): number {
    return Math.min(
      expanded ? HOME_EXPANDED_MAX_HEIGHT : HOME_COMPACT_MAX_HEIGHT,
      settings?.windowMaxHeight ?? 600
    )
  }

  containerStyle(
    settings: ShellConfig,
    activeTool: string | null,
    isInitialLoad: boolean,
    /** Main screen with the selection in the list: use the taller cap. */
    homeExpanded = false
  ): Record<string, string | undefined> {
    const { _position: position, _isDraggingState: isDraggingState } = this
    // Main screen: a manual size, else the auto width (`syncHomeAutoSize`); its height
    // stays automatic. With a tool open, the tool's requested size applies too.
    const size = activeTool
      ? this.effectiveSize
      : { width: this.effectiveSize.width, height: this._size.height }
    const springWidth = this._springWidth
    const transition =
      isDraggingState || isInitialLoad
        ? 'none'
        : springWidth !== null
          ? SPRING_WIDTH_TRANSITION
          : STATIC_TRANSITION

    return {
      left: `${position.x}px`,
      top: `${position.y}px`,
      width:
        springWidth !== null
          ? `${springWidth}px`
          : size.width
            ? `${size.width}px`
            : settings?.windowWidth
              ? `${settings.windowWidth}px`
              : undefined,
      height:
        this._springHeight !== null
          ? `${this._springHeight}px`
          : size.height
            ? `${size.height}px`
            : activeTool
              ? `${settings?.windowMaxHeight ?? 600}px`
              : undefined,
      maxWidth:
        springWidth !== null || size.width
          ? 'none'
          : settings?.windowWidth
            ? `${settings.windowWidth}px`
            : undefined,
      maxHeight: size.height ? 'none' : `${settings?.windowMaxHeight ?? 600}px`,
      '--shell-max-height': `${settings?.windowMaxHeight ?? 600}px`,
      // While the height spring runs the wrapper must fill the springing container.
      '--shell-home-max-height':
        activeTool || size.height || this._springHeight !== null
          ? 'none'
          : `${this.homeMaxHeight(settings, homeExpanded)}px`,
      opacity: settings?.opacity !== undefined ? String(settings.opacity) : undefined,
      transition,
    }
  }

  handleDragMouseDown(e: MouseEvent, containerRef: HTMLElement | null): void {
    if (e.button !== 0) return
    const target = (e.composedPath?.()[0] || e.target) as HTMLElement
    if (!(target instanceof HTMLInputElement) && !(target instanceof HTMLTextAreaElement))
      e.preventDefault()
    this._isDragging = true
    this._isDraggingState = true
    this.hasDragged = true
    // Cancel position spring — drag takes over
    this._posSpring = null
    this.host.requestUpdate()

    const zoom = getZoom()
    const startClientX = e.clientX
    const startClientY = e.clientY
    const startPosX = this._position.x
    const startPosY = this._position.y
    // Read once — re-reading offsetWidth/offsetHeight inside onMouseMove forces
    // a synchronous layout on every event (since the previous iteration just
    // wrote style.left/top), which is what made dragging feel jumpy. The
    // container's size doesn't change during a plain drag, so this is safe.
    const winWidth = containerRef ? containerRef.offsetWidth : 0
    const winHeight = containerRef ? containerRef.offsetHeight : 0
    const dw = window.innerWidth / zoom
    const dh = window.innerHeight / zoom

    const onMouseMove = (moveEvent: MouseEvent) => {
      if (!this._isDragging) return
      const deltaX = (moveEvent.clientX - startClientX) / zoom
      const deltaY = (moveEvent.clientY - startClientY) / zoom
      const newX = Math.max(0, Math.min(startPosX + deltaX, Math.max(0, dw - winWidth)))
      const newY = Math.max(0, Math.min(startPosY + deltaY, Math.max(0, dh - winHeight)))
      this._position = { x: newX, y: newY }
      if (containerRef) {
        containerRef.style.left = `${newX}px`
        containerRef.style.top = `${newY}px`
      }
    }

    const onMouseUp = () => {
      this._isDragging = false
      this._isDraggingState = false
      this.host.requestUpdate()
      window.removeEventListener('mousemove', onMouseMove)
      window.removeEventListener('mouseup', onMouseUp)
    }

    window.addEventListener('mousemove', onMouseMove)
    window.addEventListener('mouseup', onMouseUp)
  }

  handleResizeMouseDown(e: MouseEvent, direction: string, containerRef: HTMLElement | null): void {
    e.preventDefault()
    e.stopPropagation()
    this._isDragging = true
    this._isDraggingState = true
    this.hasDragged = true
    this.host.requestUpdate()

    const zoom = getZoom()
    const startClientX = e.clientX
    const startClientY = e.clientY
    const startWidth = containerRef?.offsetWidth ?? 0
    const startHeight = containerRef?.offsetHeight ?? 0
    const startX = this._position.x
    const startY = this._position.y

    const onMouseMove = (moveEvent: MouseEvent) => {
      if (!this._isDragging) return
      const deltaX = (moveEvent.clientX - startClientX) / zoom
      const deltaY = (moveEvent.clientY - startClientY) / zoom

      let newWidth = startWidth
      let newHeight = startHeight
      let newX = startX
      let newY = startY

      if (direction.includes('e')) newWidth = startWidth + deltaX
      if (direction.includes('w')) {
        newWidth = startWidth - deltaX
        newX = startX + deltaX
      }
      if (direction.includes('s')) newHeight = startHeight + deltaY
      if (direction.includes('n')) {
        newHeight = startHeight - deltaY
        newY = startY + deltaY
      }

      if (newWidth < 300) {
        if (direction.includes('w')) newX -= 300 - newWidth
        newWidth = 300
      }
      if (newHeight < 100) {
        if (direction.includes('n')) newY -= 100 - newHeight
        newHeight = 100
      }

      this._size = { width: newWidth, height: newHeight }
      if (newX !== startX || newY !== startY) this._position = { x: newX, y: newY }

      if (containerRef) {
        containerRef.style.width = `${newWidth}px`
        containerRef.style.height = `${newHeight}px`
        containerRef.style.left = `${newX}px`
        containerRef.style.top = `${newY}px`
        containerRef.style.maxWidth = 'none'
        containerRef.style.maxHeight = 'none'
      }
    }

    const onMouseUp = () => {
      this._isDragging = false
      this._isDraggingState = false
      this.host.requestUpdate()
      window.removeEventListener('mousemove', onMouseMove)
      window.removeEventListener('mouseup', onMouseUp)
    }

    window.addEventListener('mousemove', onMouseMove)
    window.addEventListener('mouseup', onMouseUp)
  }
}
