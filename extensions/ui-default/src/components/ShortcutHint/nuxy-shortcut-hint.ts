import { LitElement, html, css, customElement } from '@nuxyorg/core'

@customElement('nuxy-shortcut-hint')
export class NuxyShortcutHintElement extends LitElement {
  static styles = css`
    :host {
      display: flex;
      align-items: center;
      gap: var(--space-1);
      font-size: var(--shortcut-hint-size, var(--font-xs));
      color: var(--shortcut-hint-text, var(--text-muted));
    }

    ::slotted(.nuxy-shortcut-action) {
      display: inline-flex;
      align-items: center;
      gap: var(--space-1);
      cursor: pointer;
      border-radius: var(--radius-sm);
      padding: 1px var(--space-1);
      margin: 0 -var(--space-1);
      transition:
        opacity var(--motion-duration-fast) var(--motion-ease-standard),
        background var(--motion-duration-fast) var(--motion-ease-standard);
    }

    ::slotted(.nuxy-shortcut-action):hover {
      opacity: 0.75;
      background: var(--hover);
    }

    ::slotted(.nuxy-shortcut-action--display) {
      cursor: default;
    }

    ::slotted(.nuxy-shortcut-action--display):hover {
      opacity: 1;
      background: transparent;
    }
  `

  render() {
    return html`<slot></slot>`
  }
}

@customElement('nuxy-shortcut-sep')
export class NuxyShortcutSepElement extends LitElement {
  static styles = css`
    :host {
      opacity: 0.4;
    }
  `

  connectedCallback(): void {
    if (!this.textContent?.trim()) this.textContent = '/'
    super.connectedCallback()
  }

  render() {
    return html`<slot></slot>`
  }
}
