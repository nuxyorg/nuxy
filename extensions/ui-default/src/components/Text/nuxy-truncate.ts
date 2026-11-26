import { LitElement, html, css, customElement, property, createRef, ref } from '@nuxyorg/core'
import type { TemplateResult } from '@nuxyorg/core'

/**
 * Single-line text with an ellipsis. While `active` and the text actually overflows,
 * it scrolls back and forth (marquee) so the full text can be read.
 *
 * The `scrolling` attribute is set only after a real overflow is measured, so an
 * active row never loses its ellipsis without moving. Overflow is re-measured on
 * resize (e.g. the window's spring resize), on slot content changes and when the
 * text itself changes width.
 */
@customElement('nuxy-truncate')
export class NuxyTruncateElement extends LitElement {
  static styles = css`
    :host {
      display: block;
      overflow: hidden;
      min-width: 0;
    }

    /* inline-block + max-width: the span's width follows its text (capped at the
       host), so the resize observer also sees content swaps like "Copied!". */
    .t {
      display: inline-block;
      max-width: 100%;
      vertical-align: top;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    :host([scrolling]) .t {
      max-width: none;
      overflow: visible;
      text-overflow: clip;
      animation: slide var(--_dur, 6s) ease-in-out infinite;
    }

    :host-context(:root[data-animations='off'])[scrolling] .t,
    :host-context(:root[data-animations='reduced'])[scrolling] .t {
      animation: none;
    }

    @keyframes slide {
      0%,
      15% {
        transform: translateX(0);
      }
      70%,
      85% {
        transform: translateX(var(--_offset, 0px));
      }
      100% {
        transform: translateX(0);
      }
    }
  `

  @property({ type: Boolean, reflect: true })
  declare active: boolean

  // Not `@query`: with define semantics the class field declaration shadows the
  // decorator's getter and leaves it permanently undefined.
  private readonly textRef = createRef<HTMLSpanElement>()

  private resizeObserver: ResizeObserver | null = null
  private rafId = 0

  connectedCallback(): void {
    super.connectedCallback()
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.scheduleMeasure())
      this.resizeObserver.observe(this)
      // Reconnect: the span already exists (first connect: see firstUpdated).
      if (this.textRef.value) this.resizeObserver.observe(this.textRef.value)
    }
  }

  protected firstUpdated(): void {
    // Text changes (a row swapping its title for "Copied!") change the span's
    // width but not the host's, and a text-node edit fires no slotchange.
    if (this.textRef.value) this.resizeObserver?.observe(this.textRef.value)
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    this.resizeObserver?.disconnect()
    this.resizeObserver = null
    if (this.rafId) cancelAnimationFrame(this.rafId)
    this.rafId = 0
  }

  protected updated(): void {
    this.measure()
    this.scheduleMeasure()
  }

  private scheduleMeasure(): void {
    if (typeof requestAnimationFrame === 'undefined' || this.rafId) return
    this.rafId = requestAnimationFrame(() => {
      this.rafId = 0
      this.measure()
    })
  }

  /** Measures overflow and toggles scrolling. Public for tests. */
  measure(): void {
    const t = this.textRef.value
    if (!this.active || !t) {
      this.stopScrolling()
      return
    }
    // In ellipsis mode the span is clipped, so compare its scroll width; while
    // scrolling it is inline-block at full text width, so compare to the host.
    const overflow = this.hasAttribute('scrolling')
      ? t.offsetWidth - this.clientWidth
      : t.scrollWidth - t.clientWidth
    if (overflow > 0) {
      this.style.setProperty('--_offset', `-${overflow}px`)
      this.style.setProperty('--_dur', `${Math.max(2, Math.round(overflow / 50))}s`)
      this.setAttribute('scrolling', '')
    } else {
      this.stopScrolling()
    }
  }

  private stopScrolling(): void {
    this.removeAttribute('scrolling')
    this.style.removeProperty('--_offset')
    this.style.removeProperty('--_dur')
  }

  render(): TemplateResult {
    return html`<span class="t" ${ref(this.textRef)}
      ><slot @slotchange=${() => this.scheduleMeasure()}></slot
    ></span>`
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-truncate': NuxyTruncateElement
  }
}
