import { LitElement, html, css, nothing, customElement, property } from '@nuxyorg/core'
import type { TemplateResult } from '@nuxyorg/core'
import { parseJsonArray } from '../../utils/parse.ts'
import type { ChipBarItem } from './index.ts'

function parseItems(raw: string | null): ChipBarItem[] {
  return parseJsonArray<ChipBarItem>(raw)
}

@customElement('nuxy-chip-bar')
export class NuxyChipBarElement extends LitElement {
  static styles = css`
    :host {
      display: block;
      padding: var(--space-2) var(--space-3);
      flex-shrink: 0;
    }

    :host([chrome-active]) {
      outline: 1px solid var(--border-default);
      outline-offset: -1px;
      border-radius: var(--radius-sm);
    }

    .nuxy-chip-bar {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-2);
      margin: 0;
      padding: 0;
      list-style: none;
    }

    .nuxy-chip-bar__item {
      display: contents;
    }

    .nuxy-chip-bar__chip {
      appearance: none;
      border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.08));
      background: transparent;
      color: var(--text-muted);
      border-radius: var(--radius-sm);
      padding: 2px var(--space-2);
      font-size: var(--font-xs);
      font-family: inherit;
      line-height: 1.4;
      cursor: pointer;
      transition:
        color var(--motion-duration-fast) var(--motion-ease-standard),
        border-color var(--motion-duration-fast) var(--motion-ease-standard),
        background var(--motion-duration-fast) var(--motion-ease-standard);
    }

    .nuxy-chip-bar__chip:hover {
      color: var(--text-primary);
      border-color: var(--border-default);
    }

    .nuxy-chip-bar__chip--selected {
      color: var(--text-primary);
      background: var(--surface-overlay);
      border-color: var(--border-default);
    }

    .nuxy-chip-bar__chip--focused {
      box-shadow: 0 0 0 1px var(--control-accent);
    }
  `

  @property({ type: String })
  declare items: string
  @property({ type: String })
  declare value: string
  @property({ type: String })
  declare mode: 'select' | 'action'
  @property({ type: Number, attribute: 'focus-index' })
  declare focusIndex: number
  @property({ type: Boolean, attribute: 'chrome-active', reflect: true })
  declare chromeActive: boolean

  private getItems(): ChipBarItem[] {
    return parseItems(this.items)
  }

  private onChipClick(item: ChipBarItem): void {
    if (this.mode === 'action') {
      this.dispatchEvent(
        new CustomEvent('nuxy-chip-bar-activate', {
          detail: { id: item.id },
          bubbles: true,
          composed: true,
        })
      )
      return
    }
    this.dispatchEvent(
      new CustomEvent('nuxy-chip-bar-select', {
        detail: { id: item.id },
        bubbles: true,
        composed: true,
      })
    )
  }

  private chipClass(item: ChipBarItem, index: number): string {
    const classes = ['nuxy-chip-bar__chip']
    if (this.mode === 'select' && item.id === this.value)
      classes.push('nuxy-chip-bar__chip--selected')
    if (this.chromeActive && index === this.focusIndex) classes.push('nuxy-chip-bar__chip--focused')
    return classes.join(' ')
  }

  render(): TemplateResult {
    const items = this.getItems()
    if (items.length === 0) return html``

    return html`
      <ul class="nuxy-chip-bar" role=${this.mode === 'select' ? 'tablist' : 'toolbar'}>
        ${items.map(
          (item, index) => html`
            <li class="nuxy-chip-bar__item">
              <button
                type="button"
                class=${this.chipClass(item, index)}
                role=${this.mode === 'select' ? 'tab' : 'button'}
                aria-selected=${this.mode === 'select' ? String(item.id === this.value) : nothing}
                @click=${() => this.onChipClick(item)}
              >
                ${item.label}
              </button>
            </li>
          `
        )}
      </ul>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-chip-bar': NuxyChipBarElement
  }
}
