import { LitElement, html, css, customElement, property } from '@nuxyorg/core'

@customElement('nuxy-list-item')
export class NuxyListItemElement extends LitElement {
  @property({ type: Boolean, reflect: true })
  declare active: boolean

  protected updated(changedProperties: Map<string, any>) {
    super.updated(changedProperties)
    if (changedProperties.has('active')) {
      console.log(
        'E2E Debug: list-item active changed to',
        this.active,
        'for text',
        this.textContent?.trim()
      )
      // eslint-disable-next-line wc/no-self-class -- consumers query/style via this class from outside the element (see ListItem/index.css, settings/notes e2e specs)
      this.classList.toggle('nuxy-list-item--active', this.active)
    }
  }

  static styles = css`
    :host {
      padding: var(--nuxy-list-item-padding-block, calc(var(--space-4) - 2px))
        var(--nuxy-list-item-padding-inline, var(--space-5));
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--nuxy-list-item-gap, var(--space-4));
      cursor: pointer;
      position: relative;
    }

    :host::before {
      content: '';
      position: absolute;
      top: 0;
      bottom: 0;
      left: var(--nuxy-list-item-padding-inline, var(--space-2));
      right: var(--nuxy-list-item-padding-inline, var(--space-2));
      box-sizing: border-box;
      background-color: var(--highlight-bg, var(--syntax-comment));
      border: 1px solid var(--highlight-border, transparent);
      border-radius: var(--radius-md);
      z-index: -1;
      pointer-events: none;
      opacity: 0;
      transition: opacity var(--motion-duration-fast) var(--motion-ease-standard);
    }

    :host(:hover:not([active]))::before {
      opacity: 1;
    }
  `

  render() {
    return html`<slot></slot>`
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-list-item': NuxyListItemElement
  }
}
