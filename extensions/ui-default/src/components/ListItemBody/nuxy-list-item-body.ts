import { LitElement, html, css, customElement } from '@nuxyorg/core'

@customElement('nuxy-list-item-body')
export class NuxyListItemBodyElement extends LitElement {
  static styles = css`
    :host {
      display: flex;
      flex-direction: column;
      gap: var(--space-0);
      flex: 1;
      min-width: 0;
      padding-right: var(--nuxy-list-item-body-padding-end, var(--space-3));
    }

    :host-context(nuxy-list[compact]) {
      --nuxy-list-item-body-padding-end: 0;
    }
  `

  render() {
    return html`<slot></slot>`
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-list-item-body': NuxyListItemBodyElement
  }
}
