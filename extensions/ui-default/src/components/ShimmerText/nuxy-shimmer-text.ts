import { LitElement, html, css, customElement, property } from '@nuxyorg/core'
import type { TemplateResult } from '@nuxyorg/core'

@customElement('nuxy-shimmer-text')
export class NuxyShimmerTextElement extends LitElement {
  static styles = css`
    :host {
      display: inline-block;
      max-width: 100%;
    }

    .nuxy-shimmer-text {
      display: inline-block;
      max-width: 100%;
      background: linear-gradient(
        90deg,
        var(--nuxy-shimmer-base, var(--syntax-keyword)) 0%,
        var(--nuxy-shimmer-base, var(--syntax-keyword)) 35%,
        var(--nuxy-shimmer-highlight, rgba(255, 255, 255, 0.85)) 50%,
        var(--nuxy-shimmer-base, var(--syntax-keyword)) 65%,
        var(--nuxy-shimmer-base, var(--syntax-keyword)) 100%
      );
      background-size: 200% 100%;
      background-clip: text;
      -webkit-background-clip: text;
      color: transparent;
      animation: nuxy-shimmer-text 1.6s ease infinite;
    }

    .nuxy-shimmer-text--xs {
      font-size: var(--font-xs);
    }

    .nuxy-shimmer-text--sm {
      font-size: var(--font-sm);
    }

    .nuxy-shimmer-text--md {
      font-size: var(--font-md);
    }

    /* Shimmer a label in place, at the size of the text around it. */
    .nuxy-shimmer-text--inherit {
      font-size: inherit;
    }

    /* One sweep (a nudge): the highlight band (35–65% of a 200% wide gradient) enters
       fully off the left edge (130%) and leaves fully off the right (-30%), so it never
       starts or ends half lit. */
    .nuxy-shimmer-text--once {
      animation: nuxy-shimmer-text-once var(--nuxy-shimmer-once-ms, 1s) ease-in-out 1 both;
    }

    @keyframes nuxy-shimmer-text-once {
      0% {
        background-position: 130% 0;
      }
      100% {
        background-position: -30% 0;
      }
    }

    @keyframes nuxy-shimmer-text {
      0% {
        background-position: 100% 0;
      }
      100% {
        background-position: -100% 0;
      }
    }

    :host-context(:root[data-animations='off']) .nuxy-shimmer-text,
    :host-context(:root[data-animations='reduced']) .nuxy-shimmer-text {
      animation: none;
      color: var(--text-muted);
      background: none;
    }
  `

  @property({ type: String })
  declare size: string

  @property({ type: String })
  declare text: string

  /** Sweep the highlight across once instead of looping. */
  @property({ type: Boolean })
  declare once: boolean

  connectedCallback(): void {
    super.connectedCallback()
    if (!this.hasAttribute('role')) this.setAttribute('role', 'status')
  }

  updated(): void {
    const label = this.text?.trim() || this.textContent?.trim() || 'Loading'
    this.setAttribute('aria-label', label)
  }

  render(): TemplateResult {
    const size = this.size || 'xs'
    const className = `nuxy-shimmer-text nuxy-shimmer-text--${size}${this.once ? ' nuxy-shimmer-text--once' : ''}`

    return html`<span class=${className}>${this.text ? this.text : html`<slot></slot>`}</span>`
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-shimmer-text': NuxyShimmerTextElement
  }
}
