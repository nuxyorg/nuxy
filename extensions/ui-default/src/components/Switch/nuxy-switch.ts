import { LitElement, html, css, customElement, property } from '@nuxyorg/core'
import type { TemplateResult } from '@nuxyorg/core'

@customElement('nuxy-switch')
export class NuxySwitchElement extends LitElement {
  static styles = css`
    :host {
      display: inline-flex;
      align-items: center;
      gap: var(--space-3);
      cursor: pointer;
      user-select: none;
      font-size: var(--font-md);
      color: var(--syntax-variable);
    }

    :host([disabled]) {
      opacity: 0.4;
      cursor: not-allowed;
    }

    .nuxy-switch__track {
      width: 36px;
      height: 20px;
      border-radius: 10px;
      background: var(--syntax-comment);
      position: relative;
      transition: background var(--motion-duration-moderate) var(--motion-ease-standard);
      flex-shrink: 0;
    }

    :host([checked]) .nuxy-switch__track {
      background: var(--control-accent);
    }

    .nuxy-switch__thumb {
      position: absolute;
      top: 2px;
      left: 2px;
      width: 16px;
      height: 16px;
      border-radius: 50%;
      background: var(--syntax-variable);
      transition: transform var(--motion-transform-duration) var(--motion-ease-standard);
    }

    :host([checked]) .nuxy-switch__thumb {
      transform: translateX(16px);
    }

    .nuxy-switch__input {
      position: absolute;
      opacity: 0;
      width: 0;
      height: 0;
      pointer-events: none;
    }
  `

  @property({ type: Boolean, reflect: true })
  declare checked: boolean
  @property({ type: Boolean, reflect: true })
  declare disabled: boolean

  private handleChange(e: Event): void {
    if (this.disabled) return
    const input = e.target as HTMLInputElement
    this.checked = input.checked
    this.dispatchEvent(
      new CustomEvent('nuxy-switch-change', { detail: { checked: this.checked }, bubbles: true })
    )
  }

  private handleTrackClick(e: Event): void {
    e.preventDefault()
    if (this.disabled) return
    this.checked = !this.checked
    this.dispatchEvent(
      new CustomEvent('nuxy-switch-change', { detail: { checked: this.checked }, bubbles: true })
    )
  }

  render(): TemplateResult {
    return html`
      <input
        type="checkbox"
        role="switch"
        class="nuxy-switch__input"
        .checked=${this.checked}
        .disabled=${this.disabled}
        aria-checked=${this.checked ? 'true' : 'false'}
        @change=${this.handleChange}
      />
      <span class="nuxy-switch__track" aria-hidden="true" @click=${this.handleTrackClick}
        ><span class="nuxy-switch__thumb"></span
      ></span>
      <span class="nuxy-switch__label"><slot></slot></span>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-switch': NuxySwitchElement
  }
}
