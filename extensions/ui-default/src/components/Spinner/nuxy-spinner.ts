import { LitElement, html, css, customElement, property } from '@nuxyorg/core'
import type { TemplateResult } from '@nuxyorg/core'

const SIZES: Record<string, number> = { sm: 16, md: 24, lg: 36 }

function resolveSize(raw: string): number {
  if (raw in SIZES) return SIZES[raw]!
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? n : SIZES.md
}

@customElement('nuxy-spinner')
export class NuxySpinnerElement extends LitElement {
  static styles = css`
    :host {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      animation: nuxy-spin-fade-in var(--motion-duration-normal) var(--motion-ease-standard) both;
      animation-delay: var(--motion-duration-fast);
    }

    @keyframes nuxy-spin-fade-in {
      from {
        opacity: 0;
        scale: 0.7;
      }
      to {
        opacity: 1;
        scale: 1;
      }
    }

    .nuxy-spinner__svg {
      animation: nuxy-spin 0.75s linear infinite;
    }

    :host-context(:root[data-animations='off']) .nuxy-spinner__svg,
    :host-context(:root[data-animations='reduced']) .nuxy-spinner__svg {
      animation: none;
    }

    :host-context(:root[data-animations='off']) {
      animation: none;
    }

    @keyframes nuxy-spin {
      from {
        transform: rotate(0deg);
      }
      to {
        transform: rotate(360deg);
      }
    }

    .nuxy-spinner__circle {
      stroke: var(--control-accent);
      stroke-linecap: round;
    }
  `

  @property({ type: String })
  declare size: string

  connectedCallback(): void {
    super.connectedCallback()
    if (!this.hasAttribute('role')) this.setAttribute('role', 'status')
    if (!this.hasAttribute('aria-label')) this.setAttribute('aria-label', 'Loading…')
  }

  render(): TemplateResult {
    const px = resolveSize(this.size)
    const r = (px / 2) * 0.7
    const circumference = 2 * Math.PI * r
    const strokeWidth = px * 0.1

    return html`
      <svg
        class="nuxy-spinner__svg"
        width=${px}
        height=${px}
        viewBox="0 0 ${px} ${px}"
        fill="none"
        aria-hidden="true"
      >
        <circle
          class="nuxy-spinner__circle"
          cx=${px / 2}
          cy=${px / 2}
          r=${r}
          stroke-width=${strokeWidth}
          stroke-dasharray="${circumference * 0.7} ${circumference}"
        />
      </svg>
    `
  }
}

export function registerNuxySpinner(): void {
  // registration handled by @customElement decorator
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-spinner': NuxySpinnerElement
  }
}
