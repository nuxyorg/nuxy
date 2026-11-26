import { LitElement, html, css, nothing, customElement, property } from '@nuxyorg/core'
import type { TemplateResult } from '@nuxyorg/core'

@customElement('nuxy-link')
export class NuxyLinkElement extends LitElement {
  static styles = css`
    :host {
      display: contents;
    }

    .nuxy-link {
      color: var(--control-accent);
      text-decoration: underline;
      text-decoration-color: transparent;
      text-underline-offset: 2px;
      cursor: pointer;
      transition:
        text-decoration-color var(--motion-duration-fast) var(--motion-ease-standard),
        opacity var(--motion-duration-fast) var(--motion-ease-standard);
    }
    .nuxy-link:hover {
      text-decoration-color: var(--control-accent);
    }
    .nuxy-link--muted {
      color: var(--muted-text, var(--text-muted));
    }
    .nuxy-link--muted:hover {
      color: var(--syntax-variable);
      text-decoration-color: var(--syntax-variable);
    }
  `

  @property({ type: String })
  declare href: string
  @property({ type: String })
  declare variant: string
  @property({ type: Boolean })
  declare external: boolean

  render(): TemplateResult {
    const href = this.href || this.getAttribute('href')
    const variant = this.variant || (this.getAttribute('variant') ?? 'default')
    const external = this.external || this.hasAttribute('external')

    const anchorClass = ['nuxy-link', variant !== 'default' ? `nuxy-link--${variant}` : '']
      .filter(Boolean)
      .join(' ')

    return html`
      <a
        class=${anchorClass}
        href=${href || nothing}
        target=${external ? '_blank' : nothing}
        rel=${external ? 'noopener noreferrer' : nothing}
      >
        <slot></slot>
      </a>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-link': NuxyLinkElement
  }
}
