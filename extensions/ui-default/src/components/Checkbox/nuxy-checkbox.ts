import { LitElement, html, css, customElement, property } from '@nuxyorg/core'
import type { TemplateResult } from '@nuxyorg/core'

const CHECKMARK_ICON: TemplateResult = html`<svg
  class="nuxy-checkbox__checkmark"
  viewBox="0 0 12 9"
>
  <polyline points="1,5 4,8 11,1" />
</svg>`

@customElement('nuxy-checkbox')
export class NuxyCheckboxElement extends LitElement {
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

    .nuxy-checkbox__box {
      width: 16px;
      height: 16px;
      border: 1.5px solid var(--text-muted);
      border-radius: var(--radius-sm);
      background: transparent;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      transition:
        border-color var(--motion-duration-fast) var(--motion-ease-standard),
        background var(--motion-duration-fast) var(--motion-ease-standard);
    }

    :host([checked]) .nuxy-checkbox__box {
      border-color: var(--control-accent);
      background: var(--control-accent);
    }

    .nuxy-checkbox__checkmark {
      display: block;
      width: 9px;
      height: 9px;
      stroke: #000;
      stroke-width: 2.5;
      fill: none;
      opacity: 0;
      transform: scale(calc(1 - 0.35 * var(--motion-distance)));
      transition:
        opacity var(--motion-duration-fast) var(--motion-ease-out),
        transform var(--motion-transform-duration) var(--motion-ease-out);
    }

    :host([checked]) .nuxy-checkbox__checkmark {
      opacity: 1;
      transform: scale(1);
    }

    .nuxy-checkbox__input {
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
      new CustomEvent('nuxy-checkbox-change', { detail: { checked: this.checked }, bubbles: true })
    )
  }

  private handleBoxClick(e: Event): void {
    e.preventDefault()
    if (this.disabled) return
    this.checked = !this.checked
    this.dispatchEvent(
      new CustomEvent('nuxy-checkbox-change', { detail: { checked: this.checked }, bubbles: true })
    )
  }

  render(): TemplateResult {
    return html`
      <input
        type="checkbox"
        class="nuxy-checkbox__input"
        .checked=${this.checked}
        .disabled=${this.disabled}
        aria-checked=${this.checked ? 'true' : 'false'}
        @change=${this.handleChange}
      />
      <span class="nuxy-checkbox__box" aria-hidden="true" @click=${this.handleBoxClick}
        >${CHECKMARK_ICON}</span
      >
      <span class="nuxy-checkbox__label"><slot></slot></span>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-checkbox': NuxyCheckboxElement
  }
}
