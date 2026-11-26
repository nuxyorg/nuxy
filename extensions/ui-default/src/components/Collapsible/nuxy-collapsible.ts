// DEPRECATED: <nuxy-collapsible>, <nuxy-accordion> are unused and scheduled for removal; do not use in new code (see extensions/ui-default/src/deprecated.ts).
import { LitElement, html, css, customElement, state, type TemplateResult } from '@nuxyorg/core'

@customElement('nuxy-collapsible')
export class NuxyCollapsibleElement extends LitElement {
  static styles = css`
    :host([data-sep]) {
      border-top: 1px solid rgba(255, 255, 255, 0.06);
    }

    .nuxy-collapsible__trigger {
      display: flex;
      align-items: center;
      justify-content: space-between;
      width: 100%;
      background: transparent;
      border: none;
      color: var(--syntax-variable);
      font-size: var(--font-md);
      font-family: inherit;
      cursor: pointer;
      padding: var(--space-3) 0;
      text-align: left;
      gap: var(--space-3);
    }

    .nuxy-collapsible__trigger:hover {
      color: var(--control-accent);
    }

    .nuxy-collapsible__chevron {
      display: flex;
      align-items: center;
      flex-shrink: 0;
      opacity: 0.5;
      transition: transform var(--motion-transform-duration) var(--motion-ease-standard);
    }

    :host([open]) .nuxy-collapsible__chevron {
      transform: rotate(180deg);
    }

    .nuxy-collapsible__content {
      overflow: hidden;
      max-height: 0;
      transition: max-height var(--motion-duration-moderate) var(--motion-ease-standard);
    }

    :host([open]) .nuxy-collapsible__content {
      max-height: 9999px;
    }
  `

  @state()
  declare private isOpen: boolean

  connectedCallback(): void {
    super.connectedCallback()
    if (this.hasAttribute('default-open') || this.hasAttribute('open')) {
      this.isOpen = true
    }
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
  }

  private onToggle = (): void => {
    this.isOpen = !this.isOpen
    if (this.isOpen) this.setAttribute('open', '')
    else this.removeAttribute('open')
    this.dispatchEvent(
      new CustomEvent('nuxy-collapsible-change', {
        detail: { open: this.isOpen },
        bubbles: true,
        composed: true,
      })
    )
  }

  render(): TemplateResult {
    return html`
      <button
        type="button"
        class="nuxy-collapsible__trigger"
        aria-expanded=${this.isOpen ? 'true' : 'false'}
        @click=${this.onToggle}
      >
        <slot name="trigger"></slot>
        <span class="nuxy-collapsible__chevron" aria-hidden="true">
          <nuxy-icon name="ChevronDown" size="14" opacity="1"></nuxy-icon>
        </span>
      </button>
      <div class="nuxy-collapsible__content" aria-hidden=${!this.isOpen ? 'true' : 'false'}>
        <slot name="content"></slot>
      </div>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-collapsible': NuxyCollapsibleElement
  }
}
