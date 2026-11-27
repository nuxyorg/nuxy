/**
 * Overlay scrollbar: the scroller hides its native bar (`scrollbar-width: none`), so it
 * takes no width and the content never shifts when overflow appears or goes; a thin
 * thumb drawn on top shows the position instead. Wheel / keyboard scrolling stays native.
 */

export interface ScrollMetrics {
  scrollTop: number
  scrollHeight: number
  clientHeight: number
}

export interface ThumbGeometry {
  visible: boolean
  /** Thumb height, px. */
  size: number
  /** Thumb top from the scroller's top edge, px. */
  offset: number
}

const MIN_THUMB = 24

/** Thumb size and position for a vertical scroller; `inset` pads the track at both ends. */
export function overlayThumb(m: ScrollMetrics, inset = 4): ThumbGeometry {
  const overflow = m.scrollHeight - m.clientHeight
  // Under a pixel is zoom rounding, not something to scroll.
  if (overflow < 1) return { visible: false, size: 0, offset: 0 }
  const track = Math.max(0, m.clientHeight - inset * 2)
  const size = Math.min(track, Math.max(MIN_THUMB, (m.clientHeight / m.scrollHeight) * track))
  const progress = Math.min(1, Math.max(0, m.scrollTop / overflow))
  return { visible: true, size, offset: inset + progress * (track - size) }
}

/**
 * Keeps `thumb` in sync with `scroller`. Both must share an offset parent (the thumb is
 * absolutely positioned there). Call `attach` after each render; it rebinds only when an
 * element changed, and re-observes the scroller's children (content height changes).
 */
export class OverlayScrollbar {
  private _scroller: HTMLElement | null = null
  private _thumb: HTMLElement | null = null
  private _observer: ResizeObserver | null = null
  private readonly _onScroll = () => this.sync()

  attach(scroller: HTMLElement | null, thumb: HTMLElement | null): void {
    if (scroller !== this._scroller || thumb !== this._thumb) {
      this.detach()
      this._scroller = scroller
      this._thumb = thumb
      if (!scroller || !thumb) return
      scroller.addEventListener('scroll', this._onScroll, { passive: true })
      if (typeof ResizeObserver !== 'undefined') this._observer = new ResizeObserver(this._onScroll)
    }
    const el = this._scroller
    if (el && this._observer) {
      this._observer.disconnect()
      this._observer.observe(el)
      for (const child of Array.from(el.children)) this._observer.observe(child)
    }
    this.sync()
  }

  detach(): void {
    this._scroller?.removeEventListener('scroll', this._onScroll)
    this._observer?.disconnect()
    this._observer = null
    this._scroller = null
    this._thumb = null
  }

  sync(): void {
    const scroller = this._scroller
    const thumb = this._thumb
    if (!scroller || !thumb) return
    const g = overlayThumb(scroller)
    thumb.toggleAttribute('data-visible', g.visible)
    if (!g.visible) return
    // The scroller may sit below other content (border-top) in the shared parent.
    const top = scroller.offsetTop + scroller.clientTop + g.offset
    thumb.style.height = `${g.size}px`
    thumb.style.transform = `translateY(${top}px)`
  }
}
