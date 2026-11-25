import { LitElement, html, css, nothing, customElement, property } from '@nuxyorg/core'
import type { TemplateResult } from '@nuxyorg/core'

@customElement('nuxy-empty-state')
export class NuxyEmptyStateElement extends LitElement {
  static styles = css`
    :host {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: var(--space-6) 0;
      text-align: center;
      height: 100%;
      flex: 1;
      min-height: 0;
      box-sizing: border-box;
    }

    :host([page]) {
      padding: var(--space-6) var(--space-5);
      max-width: 420px;
      color: var(--syntax-variable);
    }

    /* Top-align in list/side-panel layouts so a leaving slide page cannot
       center the empty copy mid-viewport then jump it to the top when removed. */
    :host([start]) {
      justify-content: flex-start;
    }

    .nuxy-empty-state__title {
      text-wrap: balance;
      font-size: var(--font-lg);
      margin: 0 0 var(--space-3);
      font-weight: 600;
      color: var(--syntax-variable);
    }

    .nuxy-empty-state__message {
      max-width: 60ch;
      text-wrap: balance;
      font-size: var(--font-md);
      color: var(--empty-state-text, var(--text-secondary));
      font-weight: 500;
      margin: 0 auto var(--space-3);
    }

    :host([page]) .nuxy-empty-state__message {
      font-size: var(--font-sm);
      font-weight: 400;
    }

    .nuxy-empty-state__hint {
      text-wrap: balance;
      font-size: var(--font-sm);
      color: var(--empty-state-hint, var(--text-muted));
      opacity: var(--empty-state-hint-opacity, 0.6);
      margin: 0;
    }

    .nuxy-empty-state__error {
      font-size: var(--font-xs);
      color: var(--syntax-invalid);
      margin: 0;
    }
  `

  @property({ type: String })
  declare title: string
  @property({ type: String })
  declare message: string
  @property({ type: String })
  declare hint: string
  @property({ type: String })
  declare error: string
  @property({ type: Boolean, reflect: true })
  declare page: boolean
  /** Pin content to the top instead of vertically centering (list panels). */
  @property({ type: Boolean, reflect: true })
  declare start: boolean

  render(): TemplateResult {
    return html`
      ${this.title ? html`<h2 class="nuxy-empty-state__title">${this.title}</h2>` : nothing}
      ${this.message ? html`<p class="nuxy-empty-state__message">${this.message}</p>` : nothing}
      ${this.hint ? html`<p class="nuxy-empty-state__hint">${this.hint}</p>` : nothing}
      ${this.error ? html`<p class="nuxy-empty-state__error">${this.error}</p>` : nothing}
      <slot></slot>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-empty-state': NuxyEmptyStateElement
  }
}
