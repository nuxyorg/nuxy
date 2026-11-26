// DEPRECATED: <nuxy-tabs>, <nuxy-pagination>, <nuxy-stepper> are unused and scheduled for removal; do not use in new code (see extensions/ui-default/src/deprecated.ts).
import {
  LitElement,
  html,
  css,
  customElement,
  property,
  state,
  query as queryDecorator,
} from '@nuxyorg/core'
import type { TemplateResult } from '@nuxyorg/core'
import { parseJsonArray } from '../../utils/parse.ts'

export interface TabItemData {
  id: string
  label: string
  disabled?: boolean
}

function parseItems(raw: string | null): TabItemData[] {
  return parseJsonArray<TabItemData>(raw)
}

@customElement('nuxy-tabs')
export class NuxyTabsElement extends LitElement {
  static styles = css`
    :host {
      display: flex;
      flex-direction: column;
      width: 100%;
    }

    .nuxy-tabs__list {
      display: flex;
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
      gap: var(--space-4);
      padding: 0;
      margin: 0;
      list-style: none;
      position: relative;
    }

    .nuxy-tabs__indicator {
      position: absolute;
      bottom: -1px;
      left: 0;
      height: 2px;
      background: var(--control-accent);
      border-radius: 1px;
      opacity: 0;
      pointer-events: none;
      will-change: transform, width;
      transition:
        transform var(--motion-transform-duration) var(--motion-ease-standard),
        width var(--motion-transform-duration) var(--motion-ease-standard),
        opacity var(--motion-duration-fast) var(--motion-ease-standard);
    }

    .nuxy-tabs__indicator--visible {
      opacity: 1;
    }

    .nuxy-tabs__indicator--snap {
      transition: none;
    }

    .nuxy-tabs__trigger {
      background: transparent;
      border: none;
      color: var(--text-muted);
      font-size: var(--font-md);
      font-family: inherit;
      font-weight: 500;
      cursor: pointer;
      padding: var(--space-3) var(--space-1);
      position: relative;
      transition: color var(--motion-duration-fast) var(--motion-ease-standard);
      outline: none;
    }

    .nuxy-tabs__trigger:hover:not(:disabled) {
      color: var(--syntax-variable);
    }

    .nuxy-tabs__trigger--active {
      color: var(--control-accent);
    }

    .nuxy-tabs__trigger:disabled {
      opacity: 0.35;
      cursor: not-allowed;
    }

    .nuxy-tabs__content {
      padding: var(--space-4) 0;
      outline: none;
    }
  `

  @property({ type: String })
  declare active: string
  @property({ type: String })
  declare items: string

  @state()
  declare private indicatorTransform: string
  @state()
  declare private indicatorWidth: string
  @state()
  declare private indicatorVisible: boolean
  /** One frame of no transition so the bar does not slide in from 0 on first paint. */
  @state()
  declare private indicatorSnap: boolean

  @queryDecorator('.nuxy-tabs__list')
  declare private listEl: HTMLElement | null

  private wasIndicatorHidden = true

  constructor() {
    super()
    this.indicatorTransform = ''
    this.indicatorWidth = '0px'
    this.indicatorVisible = false
    this.indicatorSnap = false
  }

  updated(): void {
    this.syncPanelVisibility()
    this.syncIndicator()
  }

  private getItems(): TabItemData[] {
    return parseItems(this.items)
  }

  private getActiveId(): string {
    const items = this.getItems()
    return this.active || items[0]?.id || ''
  }

  private select(id: string, disabled?: boolean): void {
    if (disabled) return
    this.active = id
    this.requestUpdate()
    this.dispatchEvent(
      new CustomEvent('nuxy-tabs-change', { detail: { id }, bubbles: true, composed: true })
    )
  }

  private forEachTabPanel(fn: (el: HTMLElement, id: string) => void): void {
    const stack: Element[] = [...this.children]
    while (stack.length) {
      const node = stack.pop()!
      if (node instanceof HTMLElement && node.hasAttribute('data-tab-content')) {
        const id = node.getAttribute('data-tab-content')
        if (id) fn(node, id)
      }
      for (const child of node.children) stack.push(child)
    }
  }

  private syncPanelVisibility(): void {
    const active = this.getActiveId()
    this.forEachTabPanel((el, id) => {
      el.hidden = id !== active
    })
  }

  private syncIndicator(): void {
    const list = this.listEl
    if (!list) {
      this.indicatorVisible = false
      this.wasIndicatorHidden = true
      return
    }
    const active = this.getActiveId()
    // eslint-disable-next-line no-restricted-syntax -- measuring active tab button for indicator pose
    const trigger = list.querySelector<HTMLElement>(`[data-tab-id="${active}"]`)
    if (!trigger) {
      this.indicatorVisible = false
      this.wasIndicatorHidden = true
      return
    }
    const snap = this.wasIndicatorHidden
    this.indicatorSnap = snap
    this.indicatorTransform = `translateX(${trigger.offsetLeft}px)`
    this.indicatorWidth = `${trigger.offsetWidth}px`
    this.indicatorVisible = true
    this.wasIndicatorHidden = false
    if (snap) {
      requestAnimationFrame(() => {
        this.indicatorSnap = false
      })
    }
  }

  render(): TemplateResult {
    const items = this.getItems()
    const active = this.getActiveId()

    return html`
      <div class="nuxy-tabs__list" role="tablist">
        <div
          class=${[
            'nuxy-tabs__indicator',
            this.indicatorVisible ? 'nuxy-tabs__indicator--visible' : '',
            this.indicatorSnap ? 'nuxy-tabs__indicator--snap' : '',
          ]
            .filter(Boolean)
            .join(' ')}
          style="transform: ${this.indicatorTransform}; width: ${this.indicatorWidth};"
          aria-hidden="true"
        ></div>
        ${items.map((item) => {
          const isActive = item.id === active
          return html`
            <button
              type="button"
              role="tab"
              id="tab-${item.id}"
              data-tab-id=${item.id}
              aria-selected=${isActive ? 'true' : 'false'}
              aria-controls="panel-${item.id}"
              ?disabled=${Boolean(item.disabled)}
              class="nuxy-tabs__trigger ${isActive ? 'nuxy-tabs__trigger--active' : ''}"
              @click=${() => this.select(item.id, item.disabled)}
            >
              ${item.label}
            </button>
          `
        })}
      </div>
      <div
        class="nuxy-tabs__content"
        role="tabpanel"
        id="panel-${active}"
        aria-labelledby="tab-${active}"
        tabindex="0"
      >
        <slot></slot>
      </div>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-tabs': NuxyTabsElement
  }
}
