import { LitElement, html, css, customElement, property } from '@nuxyorg/core'

@customElement('nuxy-alert')
export class NuxyAlertElement extends LitElement {
  @property({ type: String, reflect: true })
  declare variant: string

  static styles = css`
    :host {
      padding: 7px 14px;
      font-size: var(--font-sm);
      border-bottom: 1px solid transparent;
    }

    :host([variant='danger']) {
      color: var(--color-danger);
      background: rgba(220, 50, 50, 0.08);
      border-bottom-color: rgba(220, 50, 50, 0.2);
    }

    :host([variant='warning']) {
      color: var(--color-warning);
      background: rgba(234, 179, 8, 0.08);
      border-bottom-color: rgba(234, 179, 8, 0.2);
    }

    :host([variant='info']) {
      color: var(--color-info);
      background: rgba(59, 130, 246, 0.08);
      border-bottom-color: rgba(59, 130, 246, 0.2);
    }

    :host([variant='success']) {
      color: var(--color-success);
      background: rgba(34, 197, 94, 0.08);
      border-bottom-color: rgba(34, 197, 94, 0.2);
    }
  `

  render() {
    return html`<slot></slot>`
  }
}
