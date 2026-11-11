import {
  LitElement,
  html,
  css,
  nothing,
  customElement,
  property,
  logCaughtError,
  type TemplateResult,
} from '@nuxyorg/core'
import '../Tag/nuxy-tag.ts'
import '../Icon/nuxy-icon.ts'

@customElement('nuxy-result-card')
export class NuxyResultCardElement extends LitElement {
  static styles = css`
    :host {
      position: relative;
      background: rgba(255, 255, 255, 0.02);
      border: 1px solid rgba(255, 255, 255, 0.06);
      border-radius: var(--radius-md);
      padding: 12px 16px;
      cursor: pointer;
      transition:
        background 0.2s cubic-bezier(0.4, 0, 0.2, 1),
        border-color 0.2s cubic-bezier(0.4, 0, 0.2, 1),
        transform 0.2s cubic-bezier(0.4, 0, 0.2, 1);
      display: flex;
      align-items: center;
      justify-content: space-between;
      overflow: hidden;
    }

    :host(:hover) {
      background: rgba(255, 255, 255, 0.04);
      border-color: rgba(255, 255, 255, 0.12);
      transform: translateY(-1px);
    }

    .nuxy-result-card__main {
      display: flex;
      align-items: center;
      gap: var(--space-3, 12px);
      min-width: 0;
    }

    .nuxy-result-card__icon {
      flex-shrink: 0;
      color: var(--syntax-function);
    }

    .nuxy-result-card__value {
      font-size: var(--font-xl);
      font-weight: 500;
      color: var(--syntax-variable);
    }

    .nuxy-result-card__title {
      font-size: var(--font-sm);
      color: var(--syntax-comment);
      margin-top: 2px;
    }

    .nuxy-result-card__copied {
      position: absolute;
      inset: 0;
      background: var(--bg-base);
      display: flex;
      align-items: center;
      justify-content: center;
      color: var(--syntax-function);
      font-weight: 600;
      font-size: var(--font-md);
      opacity: 0;
      pointer-events: none;
      transition: opacity 0.2s;
    }

    .nuxy-result-card__copied--show {
      opacity: 0.95;
    }

    @media (prefers-reduced-motion: reduce) {
      :host {
        transition: none;
      }
    }
  `

  @property({ attribute: 'item-id' })
  declare itemId: string
  @property()
  declare title: string
  @property()
  declare value: string
  @property({ attribute: 'provider-name' })
  declare providerName: string
  @property({ type: Boolean })
  declare copied: boolean
  /** Icon name shown before the value (e.g. a weather condition). */
  @property()
  declare icon: string
  /**
   * The item has an action: a click dispatches `nuxy-result-card-activate`
   * (the shell runs the item, same as Enter) instead of copying the value.
   */
  @property({ type: Boolean, reflect: true })
  declare actionable: boolean

  connectedCallback(): void {
    super.connectedCallback()
    this.addEventListener('click', this.onClick)
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    this.removeEventListener('click', this.onClick)
  }

  private onClick = (): void => {
    const { value, itemId } = this
    if (this.actionable) {
      this.dispatchEvent(
        new CustomEvent('nuxy-result-card-activate', {
          detail: { id: itemId },
          bubbles: true,
          composed: true,
        })
      )
      return
    }
    if (!value || !itemId) return
    navigator.clipboard
      .writeText(value)
      .catch((err) => logCaughtError('nuxy-result-card', err, 'clipboard.writeText'))
    this.dispatchEvent(
      new CustomEvent('nuxy-result-card-copy', {
        detail: { id: itemId },
        bubbles: true,
        composed: true,
      })
    )
  }

  render(): TemplateResult {
    return html`
      <div class="nuxy-result-card__main">
        ${this.icon
          ? html`<nuxy-icon class="nuxy-result-card__icon" name=${this.icon} size="28"></nuxy-icon>`
          : nothing}
        <div>
          <div class="nuxy-result-card__value">${this.value}</div>
          <div class="nuxy-result-card__title">${this.title}</div>
        </div>
      </div>
      ${this.providerName
        ? html`<nuxy-tag variant="blue">${this.providerName}</nuxy-tag>`
        : nothing}
      <div class="nuxy-result-card__copied ${this.copied ? 'nuxy-result-card__copied--show' : ''}">
        Copied!
      </div>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-result-card': NuxyResultCardElement
  }
}
