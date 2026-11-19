import {
  LitElement,
  html,
  css,
  nothing,
  customElement,
  property,
  type TemplateResult,
} from '@nuxyorg/core'
import '../Icon/nuxy-icon.ts'

/**
 * A portrait (2:3) poster cell for media grids: cover image, single-line title and
 * subtitle, plus an optional favorite star. Fixed aspect ratio keeps grid cells uniform.
 */
@customElement('nuxy-poster-card')
export class NuxyPosterCardElement extends LitElement {
  static styles = css`
    :host {
      display: flex;
      flex-direction: column;
      gap: var(--space-1);
      width: 100%;
      min-width: 0;
      cursor: pointer;
    }

    .poster {
      position: relative;
      width: 100%;
      aspect-ratio: 2 / 3;
      border-radius: var(--radius-md);
      overflow: hidden;
      background: var(--surface-overlay);
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .poster img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }

    /* No cover art: icon + title centered in the same 2:3 box. */
    .placeholder {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: var(--space-2);
      width: 100%;
      height: 100%;
      padding: var(--space-3);
      box-sizing: border-box;
      background: var(--surface-inset);
      color: var(--text-muted);
    }

    .placeholder__title {
      max-width: 100%;
      text-align: center;
      color: var(--text-secondary);
      font-size: var(--font-sm);
      line-height: 1.3;
      overflow: hidden;
      overflow-wrap: anywhere;
      display: -webkit-box;
      -webkit-line-clamp: 3;
      line-clamp: 3;
      -webkit-box-orient: vertical;
    }

    .star {
      position: absolute;
      top: var(--space-1);
      right: var(--space-1);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 2px;
      border-radius: var(--radius-sm);
      background: var(--surface-overlay);
      color: var(--color-warning);
    }

    .title {
      font-size: var(--font-sm);
      color: var(--text-primary);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .subtitle {
      font-size: var(--font-xs);
      color: var(--text-muted);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
  `

  @property({ type: String })
  declare poster: string
  @property({ type: String })
  declare title: string
  @property({ type: String })
  declare subtitle: string
  @property({ type: Boolean, reflect: true })
  declare favorite: boolean
  @property({ type: Boolean, reflect: true })
  declare active: boolean

  render(): TemplateResult {
    const title = this.title ?? ''
    return html`
      <div class="poster">
        ${this.poster
          ? html`<img src=${this.poster} alt="" loading="lazy" />`
          : html`<div class="placeholder">
              <nuxy-icon name="video" size="28" opacity="0.6"></nuxy-icon>
              <span class="placeholder__title">${title}</span>
            </div>`}
        ${this.favorite
          ? html`<span class="star"><nuxy-icon name="star" size="14"></nuxy-icon></span>`
          : nothing}
      </div>
      <span class="title">${title}</span>
      ${this.subtitle ? html`<span class="subtitle">${this.subtitle}</span>` : nothing}
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-poster-card': NuxyPosterCardElement
  }
}
