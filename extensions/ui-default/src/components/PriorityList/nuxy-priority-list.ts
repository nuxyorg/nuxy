import { LitElement, html, css, customElement, property, ref } from '@nuxyorg/core'
import { repeat } from 'lit/directives/repeat.js'
import { Motion } from '../../../../shared/motion'
import {
  createListIndicatorState,
  computeListIndicatorPosition,
  findListIndicatorElement,
  INDICATOR_SLIDE_MS,
  trackIndicatorResize,
  updateListIndicatorElement,
  type IndicatorResizeTracker,
  type ListIndicatorState,
} from '../../hooks/list-indicator'
import {
  scrollBiasForIndexChange,
  smoothScrollIntoViewIfNeeded,
} from '../../hooks/scroll-into-view'

export interface PriorityListItem {
  value: string
  label: string
}

function parseItems(raw: string): PriorityListItem[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter(
        (item): item is PriorityListItem =>
          !!item &&
          typeof item === 'object' &&
          'value' in item &&
          typeof (item as PriorityListItem).value === 'string' &&
          'label' in item &&
          typeof (item as PriorityListItem).label === 'string'
      )
      .map((item) => ({ value: item.value, label: item.label }))
  } catch {
    return []
  }
}

const FLIP_MS = INDICATOR_SLIDE_MS
const FLIP_EASE = Motion.ease.standard

@customElement('nuxy-priority-list')
export class NuxyPriorityListElement extends LitElement {
  static styles = css`
    :host {
      display: block;
      width: 100%;
    }

    .nuxy-priority-list {
      display: flex;
      flex-direction: column;
      gap: var(--space-1);
      margin-top: var(--space-2);
      position: relative;
    }

    .indicator {
      position: absolute;
      left: 0;
      right: 0;
      top: 0;
      box-sizing: border-box;
      background-color: var(--highlight-bg, var(--syntax-comment));
      border: 1px solid var(--highlight-border, transparent);
      border-radius: var(--radius-sm);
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

    .nuxy-priority-list__item {
      display: flex;
      align-items: center;
      gap: var(--space-2);
      padding: var(--space-1) var(--space-2);
      border-radius: var(--radius-sm);
      font-size: var(--font-sm);
      color: var(--syntax-variable);
      position: relative;
      z-index: 1;
    }

    .nuxy-priority-list__rank {
      min-width: 1.25rem;
      opacity: 0.45;
      font-variant-numeric: tabular-nums;
      text-align: right;
      transition: opacity var(--motion-duration-fast) var(--motion-ease-standard);
    }

    .nuxy-priority-list__item--focused .nuxy-priority-list__rank {
      opacity: 0.85;
    }

    .nuxy-priority-list__label {
      flex: 1;
      min-width: 0;
    }
  `

  /** JSON-encoded `PriorityListItem[]` in display order. */
  @property({ type: String })
  declare items: string

  /** Index of the focused item, or -1 when not editing. */
  @property({ type: Number, attribute: 'active-index' })
  declare activeIndex: number

  /** When true, highlights the active item. */
  @property({ type: Boolean, reflect: true })
  declare editing: boolean

  @property({ type: Number, attribute: 'scroll-speed' })
  declare scrollSpeed: number

  private _indicatorState: ListIndicatorState = createListIndicatorState()
  private _flipPositions = new Map<string, number>()
  private _prevIndicatorTop: number | null = null
  /** Rendered row elements by item value (kept by per-row `ref()` callbacks). */
  private _itemEls = new Map<string, HTMLElement>()
  private _itemRefs = new Map<string, (el: Element | undefined) => void>()
  /** Item values in the order of the last render, i.e. the current DOM order. */
  private _renderedValues: string[] = []
  private _resizeTracker: IndicatorResizeTracker | null = null

  connectedCallback(): void {
    super.connectedCallback()
    // A row whose label wraps (narrower window) only shows up as a size change.
    this._resizeTracker = trackIndicatorResize(this, () => this._followResize())
    if (this.hasUpdated) this._resizeTracker.sync(this._renderedItems())
  }

  disconnectedCallback(): void {
    this._resizeTracker?.disconnect()
    this._resizeTracker = null
    super.disconnectedCallback()
  }

  /** Re-measure in place (no slide-from-previous-row) when layout changes size. */
  private _followResize(): void {
    if (this.offsetHeight === 0) return
    const target = this._resolveActiveItem()
    if (!target || target.offsetHeight === 0) return
    const indicator = findListIndicatorElement(this)
    if (!indicator) return
    this._indicatorState = updateListIndicatorElement(indicator, target, this._indicatorState, {
      resize: true,
    })
  }

  private _itemRef(value: string): (el: Element | undefined) => void {
    let fn = this._itemRefs.get(value)
    if (!fn) {
      fn = (el) => {
        if (el) this._itemEls.set(value, el as HTMLElement)
        else this._itemEls.delete(value)
      }
      this._itemRefs.set(value, fn)
    }
    return fn
  }

  /** Rendered rows in DOM order. */
  private _renderedItems(): HTMLElement[] {
    return this._renderedValues
      .map((value) => this._itemEls.get(value))
      .filter((el): el is HTMLElement => el !== undefined)
  }

  protected willUpdate(changedProperties: Map<string, unknown>): void {
    // Runs before the next render, so the rows are still the ones on screen.
    if (this._itemEls.size === 0) return

    if (changedProperties.has('items')) {
      const positions = new Map<string, number>()
      for (const [value, el] of this._itemEls) positions.set(value, el.offsetTop)
      if (positions.size > 0) this._flipPositions = positions
    }

    if (changedProperties.has('items') || changedProperties.has('activeIndex')) {
      const target = this._resolveActiveItem()
      if (target) this._prevIndicatorTop = target.offsetTop
    }
  }

  protected updated(changedProperties: Map<string, unknown>): void {
    this._resizeTracker?.sync(this._renderedItems())
    const indexChanged = changedProperties.has('activeIndex')
    const editingChanged = changedProperties.has('editing')
    const itemsChanged = changedProperties.has('items')

    if (!indexChanged && !editingChanged && !itemsChanged) return

    if (indexChanged && this.editing && this.activeIndex >= 0 && !itemsChanged) {
      const previousActiveIndex = changedProperties.get('activeIndex') as number
      requestAnimationFrame(() => {
        const target = this._resolveActiveItem()
        if (!target) return
        smoothScrollIntoViewIfNeeded(target, {
          scrollBias: scrollBiasForIndexChange(this.activeIndex, previousActiveIndex),
          scrollSpeed: Number.isFinite(this.scrollSpeed) ? this.scrollSpeed : 0.15,
        })
      })
    }

    const shouldFlip = itemsChanged && this._flipPositions.size > 0
    if (shouldFlip) {
      requestAnimationFrame(() => {
        this._runFlipAnimation()
        this._flipPositions.clear()
        requestAnimationFrame(() => this._updateIndicator())
      })
      return
    }

    requestAnimationFrame(() => this._updateIndicator())
  }

  private _runFlipAnimation(): void {
    for (const [value, el] of this._itemEls) {
      const prevTop = this._flipPositions.get(value)
      if (prevTop === undefined) continue
      const delta = prevTop - el.offsetTop
      if (Math.abs(delta) < 1) continue

      el.style.transition = 'none'
      el.style.transform = `translateY(${delta}px)`
      void el.offsetHeight
      el.style.transition = `transform ${FLIP_MS}ms ${FLIP_EASE}`
      el.style.transform = ''

      const clear = () => {
        el.style.transition = ''
        el.style.transform = ''
        el.removeEventListener('transitionend', clear)
      }
      el.addEventListener('transitionend', clear)
    }
  }

  private _resolveActiveItem(): HTMLElement | null {
    if (!this.editing || !Number.isInteger(this.activeIndex) || this.activeIndex < 0) return null
    return this._renderedItems()[this.activeIndex] ?? null
  }

  private _updateIndicator(): void {
    if (this.offsetHeight === 0) return
    const target = this._resolveActiveItem()
    if (target && target.offsetHeight === 0) return
    const indicator = findListIndicatorElement(this)
    if (!indicator) return

    if (target && this._prevIndicatorTop !== null) {
      const { transform, height } = computeListIndicatorPosition(target)
      const nextTop = target.offsetTop
      if (Math.abs(this._prevIndicatorTop - nextTop) > 1) {
        indicator.style.transition = 'none'
        indicator.style.transform = `translateY(${this._prevIndicatorTop}px)`
        indicator.style.height = height
        indicator.classList.add('visible')
        void indicator.offsetHeight
        indicator.style.transition = ''
        indicator.style.transform = transform
        indicator.style.height = height
        this._indicatorState = {
          wasHidden: false,
          slidingUntil: performance.now() + INDICATOR_SLIDE_MS,
        }
        this._prevIndicatorTop = null
        return
      }
      this._prevIndicatorTop = null
    }

    this._indicatorState = updateListIndicatorElement(indicator, target, this._indicatorState)
  }

  render() {
    const parsed = parseItems(this.items)
    this._renderedValues = parsed.map((item) => item.value)
    if (parsed.length === 0) return html``

    return html`
      <div class="nuxy-priority-list" role="list">
        <div class="indicator"></div>
        ${repeat(
          parsed,
          (item) => item.value,
          (item, index) => html`
            <div
              class="nuxy-priority-list__item ${this.editing && index === this.activeIndex
                ? 'nuxy-priority-list__item--focused'
                : ''}"
              role="listitem"
              data-value=${item.value}
              ${ref(this._itemRef(item.value))}
            >
              <span class="nuxy-priority-list__rank">${index + 1}.</span>
              <span class="nuxy-priority-list__label">${item.label}</span>
            </div>
          `
        )}
      </div>
    `
  }
}
