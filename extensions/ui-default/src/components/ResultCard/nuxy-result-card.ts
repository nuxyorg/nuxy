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
    /* Flat list row — same inset highlight as nuxy-list-item, no nested box chrome. */
    :host {
      position: relative;
      isolation: isolate;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--space-4);
      padding: calc(var(--space-4) - 2px) var(--space-5);
      cursor: pointer;
      overflow: hidden;
      background: transparent;
      border: none;
      border-radius: 0;
    }

    :host::before {
      content: '';
      position: absolute;
      top: 0;
      bottom: 0;
      left: var(--space-2);
      right: var(--space-2);
      box-sizing: border-box;
      background-color: var(--highlight-bg, var(--syntax-comment));
      border: 1px solid var(--highlight-border, transparent);
      border-radius: var(--radius-md);
      z-index: -1;
      pointer-events: none;
      opacity: 0;
      transition: opacity var(--motion-duration-fast) var(--motion-ease-standard);
    }

    :host(:hover:not([data-active]))::before {
      opacity: 1;
    }

    :host([data-active])::before {
      opacity: 1;
    }

    .nuxy-result-card__main {
      display: flex;
      align-items: center;
      gap: var(--space-3);
      min-width: 0;
      flex: 1;
    }

    .nuxy-result-card__icon {
      flex-shrink: 0;
      color: var(--syntax-function);
    }

    .nuxy-result-card__text {
      min-width: 0;
      flex: 1;
    }

    .nuxy-result-card__value {
      font-size: var(--font-md);
      font-weight: 500;
      color: var(--syntax-variable);
      line-height: 1.3;
    }

    .nuxy-result-card__title {
      font-size: var(--font-sm);
      color: var(--text-muted);
      margin-top: 0;
      line-height: 1.2;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .nuxy-result-card__tag {
      flex-shrink: 0;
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
      transition: opacity var(--motion-duration-moderate) var(--motion-ease-standard);
      z-index: 1;
    }

    .nuxy-result-card__copied--show {
      opacity: 0.95;
    }

    :host-context(:root[data-animations='off'])::before {
      transition: none;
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
          ? html`<nuxy-icon class="nuxy-result-card__icon" name=${this.icon} size="20"></nuxy-icon>`
          : nothing}
        <div class="nuxy-result-card__text">
          <div class="nuxy-result-card__value">${this.value}</div>
          <div class="nuxy-result-card__title" title=${this.title || nothing}>${this.title}</div>
        </div>
      </div>
      ${this.providerName
        ? html`<nuxy-tag class="nuxy-result-card__tag" variant="accent"
            >${this.providerName}</nuxy-tag
          >`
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
