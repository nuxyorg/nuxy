import { LitElement, html, css, nothing, customElement, property } from '@nuxyorg/core'
import type { TemplateResult } from '@nuxyorg/core'

/**
 * Small label chip. `variant` picks a color (`accent` follows the theme).
 *
 * `removable` shows a × that dispatches `nuxy-tag-remove` on click. The ×
 * is a mouse affordance only: Nuxy is keyboard-first, so the host tool must
 * also bind a key action that removes the focused/selected tag (for example
 * `Backspace` or `Delete` via `useToolKeyActions`) and show it in the status bar.
 */
@customElement('nuxy-tag')
export class NuxyTagElement extends LitElement {
  static styles = css`
    :host {
      display: inline-flex;
      align-items: center;
      gap: var(--space-1);
      padding: 2px var(--space-3);
      border-radius: var(--radius-xl);
      background: rgba(255, 255, 255, 0.07);
      border: 1px solid rgba(255, 255, 255, 0.1);
      color: var(--syntax-variable);
      font-size: var(--font-sm);
      line-height: 1.4;
      white-space: nowrap;
      max-width: 200px;
    }

    :host([removable]) {
      padding-right: var(--space-2);
    }

    .nuxy-tag__remove {
      background: transparent;
      border: none;
      padding: 0;
      margin: 0;
      color: var(--text-muted);
      cursor: pointer;
      display: flex;
      align-items: center;
      transition: color var(--motion-duration-fast) var(--motion-ease-standard);
      flex-shrink: 0;
    }

    .nuxy-tag__remove:hover {
      color: var(--text-primary);
    }

    .nuxy-tag__label {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    /* Color variants */
    :host([variant='accent']) {
      background: color-mix(in srgb, var(--control-accent) 12%, transparent);
      border-color: color-mix(in srgb, var(--control-accent) 25%, transparent);
      color: var(--control-accent);
    }
    :host([variant='blue']) {
      background: rgba(42, 192, 255, 0.12);
      border-color: rgba(42, 192, 255, 0.25);
      color: var(--syntax-operator);
    }
    :host([variant='green']) {
      background: rgba(204, 255, 45, 0.1);
      border-color: rgba(204, 255, 45, 0.2);
      color: var(--syntax-green);
    }
    :host([variant='orange']) {
      background: rgba(249, 103, 43, 0.1);
      border-color: rgba(249, 103, 43, 0.2);
      color: var(--syntax-orange);
    }
    :host([variant='red']) {
      background: rgba(255, 29, 100, 0.1);
      border-color: rgba(255, 29, 100, 0.2);
      color: var(--syntax-invalid);
    }
  `

  @property({ type: String, reflect: true })
  declare variant: string
  @property({ type: Boolean, reflect: true })
  declare removable: boolean

  private onRemoveClick = (): void => {
    this.dispatchEvent(new CustomEvent('nuxy-tag-remove', { bubbles: true, composed: true }))
  }

  render(): TemplateResult {
    return html`
      <span class="nuxy-tag__label"><slot></slot></span>
      ${this.removable
        ? html`<button
            type="button"
            class="nuxy-tag__remove"
            aria-label="Remove"
            @click=${this.onRemoveClick}
          >
            <nuxy-icon name="close" size="12" opacity="1"></nuxy-icon>
          </button>`
        : nothing}
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-tag': NuxyTagElement
  }
}
