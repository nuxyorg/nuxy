// DEPRECATED: <nuxy-icon-button> is unused and scheduled for removal; do not use in new code (see extensions/ui-default/src/deprecated.ts).
import { LitElement, html, css, customElement, property, nothing } from '@nuxyorg/core'
import type { TemplateResult } from '@nuxyorg/core'
import { mirrorAttrs } from '../../utils/mirror-attrs.ts'
import { buttonType } from '../../utils/button-type.ts'

const MIRROR_ATTRS = ['disabled', 'type', 'aria-label', 'aria-disabled', 'tabindex', 'title']

@customElement('nuxy-icon-button')
export class NuxyIconButtonElement extends LitElement {
  static styles = css`
    :host {
      display: contents;
    }

    .nuxy-icon-button {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      background: transparent;
      border: 1px solid transparent;
      border-radius: var(--radius-md);
      color: var(--syntax-variable);
      cursor: pointer;
      padding: 0;
      transition:
        background var(--motion-duration-fast) var(--motion-ease-standard),
        color var(--motion-duration-fast) var(--motion-ease-standard),
        border-color var(--motion-duration-fast) var(--motion-ease-standard);
      flex-shrink: 0;
      outline: none;
    }

    .nuxy-icon-button--sm {
      width: 24px;
      height: 24px;
    }
    .nuxy-icon-button--md {
      width: 32px;
      height: 32px;
    }
    .nuxy-icon-button--lg {
      width: 40px;
      height: 40px;
    }

    .nuxy-icon-button:hover:not(:disabled) {
      background: rgba(255, 255, 255, 0.07);
    }

    .nuxy-icon-button:active:not(:disabled) {
      background: rgba(255, 255, 255, 0.12);
    }

    .nuxy-icon-button--ghost:hover:not(:disabled) {
      background: rgba(255, 255, 255, 0.05);
      color: var(--control-accent);
    }

    .nuxy-icon-button--danger:hover:not(:disabled) {
      background: rgba(255, 29, 100, 0.1);
      color: var(--syntax-invalid);
    }

    .nuxy-icon-button:disabled {
      opacity: 0.35;
      cursor: not-allowed;
    }

    .nuxy-icon-button:focus-visible {
      border-color: var(--control-accent);
    }
  `

  @property({ type: String })
  declare size: string
  @property({ type: String })
  declare variant: string

  render(): TemplateResult {
    const { size, variant } = this
    const className = [
      'nuxy-icon-button',
      `nuxy-icon-button--${size}`,
      variant !== 'default' ? `nuxy-icon-button--${variant}` : '',
    ]
      .filter(Boolean)
      .join(' ')

    const mirroredAttrs = mirrorAttrs(this, MIRROR_ATTRS)

    return html`
      <button
        class=${className}
        ?disabled=${this.hasAttribute('disabled')}
        type=${buttonType(mirroredAttrs['type'])}
        aria-label=${mirroredAttrs['aria-label'] ?? nothing}
        title=${mirroredAttrs['title'] ?? nothing}
        tabindex=${mirroredAttrs['tabindex'] ?? nothing}
      >
        <slot></slot>
      </button>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-icon-button': NuxyIconButtonElement
  }
}
