import { LitElement, html, css, nothing, customElement, property } from '@nuxyorg/core'
import type { TemplateResult } from '@nuxyorg/core'
import { parseJsonArray } from '../../utils/parse.ts'

export interface BreadcrumbCeItem {
  label: string
  href?: string
  index?: number
}

function parseItems(raw: string | null): BreadcrumbCeItem[] {
  return parseJsonArray<BreadcrumbCeItem>(raw)
}

@customElement('nuxy-breadcrumb')
export class NuxyBreadcrumbElement extends LitElement {
  static styles = css`
    :host {
      display: block;
      padding: var(--space-2) var(--space-3) 0;
      flex-shrink: 0;
    }

    :host([chrome-active]) {
      outline: 1px solid var(--border-default);
      outline-offset: -1px;
      border-radius: var(--radius-sm);
    }

    .nuxy-breadcrumb {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 0;
      list-style: none;
      margin: 0;
      padding: 0;
      font-size: var(--font-sm);
    }

    .nuxy-breadcrumb__item {
      display: inline-flex;
      align-items: center;
    }

    .nuxy-breadcrumb__link {
      color: var(--muted-text, var(--text-muted));
      text-decoration: none;
      cursor: pointer;
      transition: color var(--motion-duration-fast) var(--motion-ease-standard);
      padding: 2px 4px;
      border-radius: var(--radius-sm);
      border: none;
      background: transparent;
      font: inherit;
    }

    .nuxy-breadcrumb__link:hover {
      color: var(--syntax-variable);
    }

    .nuxy-breadcrumb__link--focused {
      box-shadow: 0 0 0 1px var(--control-accent);
      color: var(--syntax-variable);
    }

    .nuxy-breadcrumb__current {
      color: var(--syntax-variable);
      padding: 2px 4px;
      font-weight: 500;
    }

    .nuxy-breadcrumb__sep {
      display: inline-flex;
      align-items: center;
      color: var(--muted-text, var(--text-muted));
      padding: 0 var(--space-1);
      user-select: none;
      opacity: 0.5;
    }
  `

  @property({ type: String })
  declare items: string
  /** Optional text separator; defaults to a chevron-right icon. */
  @property({ type: String })
  declare separator: string
  @property({ type: Number, attribute: 'focus-index' })
  declare focusIndex: number
  @property({ type: Boolean, attribute: 'chrome-active', reflect: true })
  declare chromeActive: boolean

  private renderItem(item: BreadcrumbCeItem, idx: number, total: number): TemplateResult {
    const isLast = idx === total - 1
    const itemIndex = item.index ?? idx
    const isFocused = this.chromeActive && !isLast && idx === this.focusIndex
    const sep =
      idx > 0
        ? html`<span class="nuxy-breadcrumb__sep" aria-hidden="true"
            >${this.separator ||
            html`<nuxy-icon name="chevron-right" size="12" opacity="1"></nuxy-icon>`}</span
          >`
        : nothing

    let content: TemplateResult
    if (isLast) {
      content = html`<span class="nuxy-breadcrumb__current" aria-current="page"
        >${item.label}</span
      >`
    } else if (item.href) {
      content = html`<a href=${item.href} class="nuxy-breadcrumb__link">${item.label}</a>`
    } else {
      content = html`
        <button
          type="button"
          class="nuxy-breadcrumb__link ${isFocused ? 'nuxy-breadcrumb__link--focused' : ''}"
          @click=${() =>
            this.dispatchEvent(
              new CustomEvent('nuxy-breadcrumb-navigate', {
                detail: { index: itemIndex },
                bubbles: true,
                composed: true,
              })
            )}
        >
          ${item.label}
        </button>
      `
    }

    return html`<li class="nuxy-breadcrumb__item">${sep}${content}</li>`
  }

  render(): TemplateResult {
    const rawItems = this.items || this.getAttribute('items')
    const items = parseItems(rawItems)

    return html`
      <nav aria-label="Breadcrumb">
        <ol class="nuxy-breadcrumb">
          ${items.map((item, idx) => this.renderItem(item, idx, items.length))}
        </ol>
      </nav>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-breadcrumb': NuxyBreadcrumbElement
  }
}
