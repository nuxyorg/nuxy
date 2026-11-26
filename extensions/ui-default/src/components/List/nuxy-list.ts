import { LitElement, html, css, customElement, property } from '@nuxyorg/core'
import { scrollListActiveItem } from '../../hooks/scroll-into-view'
import {
  createListIndicatorState,
  findListIndicatorElement,
  resolveActiveItem,
  trackIndicatorResize,
  updateListIndicatorElement,
  type IndicatorResizeTracker,
  type IndicatorUpdateOptions,
  type ListIndicatorState,
} from '../../hooks/list-indicator'

@customElement('nuxy-list')
export class NuxyListElement extends LitElement {
  @property({ type: String, attribute: 'max-height', reflect: true })
  declare maxHeight: string
  @property({ type: Number, attribute: 'active-index' })
  declare activeIndex: number
  /**
   * Opaque identity for the row set (e.g. home section id). When it changes the
   * highlight snaps instead of sliding from the previous rows' positions.
   */
  @property({ type: String, attribute: 'list-key' })
  declare listKey: string
  /**
   * The row the user is "inside" while focus is in another panel (e.g. Settings'
   * section while its rows are focused). With `active-index < 0`, every other row
   * dims and this one stays full; ignored while the list itself is active.
   */
  @property({ type: Number, attribute: 'current-index' })
  declare currentIndex: number
  @property({ type: Number, attribute: 'scroll-lookahead' })
  declare scrollLookahead: number
  @property({ type: Number, attribute: 'scroll-speed' })
  declare scrollSpeed: number
  /** When true, slotted list items share a fixed row height (single-line label + meta). */
  @property({ type: Boolean, attribute: 'uniform-items', reflect: true })
  declare uniformItems: boolean
  /**
   * Dense rows for narrow side rails (icon + short label). Tightens host padding and
   * the slotted items' padding/gap via `--nuxy-list-item-*` variables.
   */
  @property({ type: Boolean, reflect: true })
  declare compact: boolean

  private _indicatorState: ListIndicatorState = createListIndicatorState()
  private _visibilityObserver: IntersectionObserver | null = null
  private _childObserver: MutationObserver | null = null
  private _resizeTracker: IndicatorResizeTracker | null = null
  private _observersAttached = false

  connectedCallback(): void {
    super.connectedCallback()
    // Re-attached after a move in the DOM; the first attach waits for firstUpdated.
    if (this.hasUpdated) this._attachObservers()
  }

  disconnectedCallback(): void {
    this._visibilityObserver?.disconnect()
    this._visibilityObserver = null
    this._childObserver?.disconnect()
    this._childObserver = null
    this._resizeTracker?.disconnect()
    this._resizeTracker = null
    this._observersAttached = false
    super.disconnectedCallback()
  }

  protected firstUpdated(): void {
    this._attachObservers()
  }

  private _attachObservers(): void {
    if (this._observersAttached) return
    this._observersAttached = true

    this._visibilityObserver = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting) && this.activeIndex >= 0) {
          requestAnimationFrame(() => this._updateIndicator())
        }
      },
      { threshold: 0 }
    )
    this._visibilityObserver.observe(this)

    // Rows that grow in place (wrapped text, a loaded image, a progress bar) and
    // rows above the active one only show up as size changes.
    this._resizeTracker = trackIndicatorResize(this, () => {
      if (this.activeIndex >= 0) this._updateIndicator({ resize: true })
    })
    this._resizeTracker.sync(this._items())

    this._childObserver = new MutationObserver(() => {
      this._syncCurrent()
      this._resizeTracker?.sync(this._items())
      if (this.activeIndex >= 0) {
        // Rows were added/removed/replaced — not a keyboard move. Snap so a
        // swapped list (home category drill-in) does not slide the highlight.
        this._indicatorState = { wasHidden: true }
        requestAnimationFrame(() => this._updateIndicator())
      }
    })
    this._childObserver.observe(this, { childList: true, subtree: true })
  }

  /** Same rows `resolveActiveItem` indexes into (light DOM, may sit inside wrappers). */
  private _items(): HTMLElement[] {
    // eslint-disable-next-line no-restricted-syntax
    return Array.from(this.querySelectorAll<HTMLElement>('nuxy-list-item'))
  }

  static styles = css`
    :host {
      display: flex;
      flex-direction: column;
      position: relative;
      padding-block: var(--space-2);
      gap: var(--space-0);
    }

    :host([max-height='md']) {
      max-height: 320px;
    }

    :host([uniform-items]) ::slotted(nuxy-list-item) {
      min-height: var(
        --nuxy-list-item-uniform-height,
        calc((var(--space-4) - 2px) * 2 + 1.25rem + var(--space-0) + 1rem)
      );
      max-height: var(
        --nuxy-list-item-uniform-height,
        calc((var(--space-4) - 2px) * 2 + 1.25rem + var(--space-0) + 1rem)
      );
      box-sizing: border-box;
      overflow: hidden;
    }

    :host([compact]) {
      padding-block: var(--space-2);
      padding-inline: var(--space-2);
      gap: var(--space-1);
      --nuxy-list-indicator-inset: var(--space-2);
    }

    :host([compact]) ::slotted(nuxy-list-item) {
      --nuxy-list-item-padding-block: var(--space-3);
      --nuxy-list-item-padding-inline: var(--space-3);
      --nuxy-list-item-gap: var(--space-3);
    }

    ::slotted(nuxy-list-item) {
      transition: opacity var(--motion-duration-fast) var(--motion-ease-standard);
    }

    :host([dimmed]) ::slotted(nuxy-list-item:not([current])) {
      opacity: 0.45;
    }

    .indicator {
      position: absolute;
      left: var(--nuxy-list-indicator-inset, var(--space-2));
      right: var(--nuxy-list-indicator-inset, var(--space-2));
      top: 0;
      box-sizing: border-box;
      background-color: var(--highlight-bg, var(--syntax-comment));
      border: 1px solid var(--highlight-border, transparent);
      border-radius: var(--radius-md);
      pointer-events: none;
      opacity: 0;
      will-change: transform, height;
      transition:
        transform var(--motion-transform-duration) var(--motion-ease-standard),
        height var(--motion-transform-duration) var(--motion-ease-standard),
        opacity var(--motion-duration-fast) var(--motion-ease-standard);
    }

    .indicator.visible {
      opacity: 1;
    }
  `

  updated(changedProperties: Map<string, unknown>): void {
    const listKeyChanged = changedProperties.has('listKey')
    if (listKeyChanged) {
      // New row set (e.g. home category enter/exit): snap, don't slide.
      this._indicatorState = { wasHidden: true }
    }
    if (changedProperties.has('activeIndex') || changedProperties.has('currentIndex')) {
      this._syncCurrent()
    }
    if (changedProperties.has('activeIndex') || listKeyChanged) {
      const previousActiveIndex = changedProperties.get('activeIndex') as number | undefined
      const scrollLookaheadPadding = Number.isFinite(this.scrollLookahead)
        ? this.scrollLookahead
        : undefined
      const scrollSpeed = Number.isFinite(this.scrollSpeed) ? this.scrollSpeed : undefined
      scrollListActiveItem(this, this.activeIndex, previousActiveIndex, {
        scrollLookaheadPadding,
        scrollSpeed,
        // First active index of a freshly rendered list (e.g. back on the home page
        // with the closed tool selected): open already scrolled, don't glide there.
        // Same when list-key swaps the rows under a reused host.
        instant: previousActiveIndex === undefined || listKeyChanged,
      })
      requestAnimationFrame(() => this._updateIndicator())
    }
  }

  /** `dimmed` on the host + `current` on the row named by `current-index`. */
  private _syncCurrent(): void {
    const current =
      !(this.activeIndex >= 0) && Number.isInteger(this.currentIndex) && this.currentIndex >= 0
        ? resolveActiveItem(this, this.currentIndex, 'nuxy-list-item')
        : null
    this.toggleAttribute('dimmed', current !== null)
    // eslint-disable-next-line no-restricted-syntax
    for (const item of this.querySelectorAll('nuxy-list-item')) {
      item.toggleAttribute('current', item === current)
    }
  }

  private _updateIndicator(options: IndicatorUpdateOptions = {}): void {
    if (this.offsetHeight === 0) return
    const target = resolveActiveItem(this, this.activeIndex, 'nuxy-list-item')
    if (target && target.offsetHeight === 0) return
    const indicator = findListIndicatorElement(this)
    if (!indicator) return
    this._indicatorState = updateListIndicatorElement(
      indicator,
      target,
      this._indicatorState,
      options
    )
  }

  render() {
    return html`<div class="indicator"></div>
      <slot></slot>`
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-list': NuxyListElement
  }
}
