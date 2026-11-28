import { LitElement, html, css, nothing, customElement, property } from '@nuxyorg/core'
import type { TemplateResult } from '@nuxyorg/core'

@customElement('nuxy-section-header')
export class NuxySectionHeaderElement extends LitElement {
  static styles = css`
    :host {
      padding: 8px 12px 0;
      display: flex;
      align-items: baseline;
      gap: 8px;
    }

    /* Zero-height so an action (e.g. a loading spinner) never changes the header
       height — otherwise result lists bounce while providers load. */
    .nuxy-section-header__action {
      margin-left: auto;
      display: flex;
      align-items: center;
      align-self: center;
      height: 0;
      overflow: visible;
    }

    ::slotted([slot='action']) {
      margin-left: auto;
    }

    .nuxy-section-header__label {
      font-size: var(--font-xs);
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: var(--text-muted);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      min-width: 0;
      flex: 0 1 auto;
    }

    .nuxy-section-header__desc {
      font-size: var(--font-sm);
      color: var(--text-muted);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      min-width: 0;
      /* Gives up its width before the label does. */
      flex: 0 4 auto;
    }
  `

  @property({ type: String })
  declare label: string
  @property({ type: String })
  declare description: string

  render(): TemplateResult {
    return html`
      <span class="nuxy-section-header__label">${this.label}</span>
      ${this.description
        ? html`<span class="nuxy-section-header__desc">${this.description}</span>`
        : nothing}
      <span class="nuxy-section-header__action"><slot name="action"></slot></span>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-section-header': NuxySectionHeaderElement
  }
}
