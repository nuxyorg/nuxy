import { LitElement, html, css, nothing, customElement, property } from '@nuxyorg/core'
import type { TemplateResult } from '@nuxyorg/core'

export interface PropertyRowData {
  label: string
  value: string
}

function parseRows(raw: string | null): PropertyRowData[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as PropertyRowData[]
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

@customElement('nuxy-properties-panel')
export class NuxyPropertiesPanelElement extends LitElement {
  static styles = css`
    :host {
      display: block;
      background: var(--surface-overlay, rgba(255, 255, 255, 0.05));
      border-radius: var(--radius-lg);
      padding: var(--space-3) var(--space-4);
      font-size: var(--font-sm);
    }

    .nuxy-properties-panel__title {
      font-weight: 600;
      margin-bottom: var(--space-3);
      padding-bottom: var(--space-2);
      border-bottom: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.1));
      opacity: 0.9;
    }

    .nuxy-properties-panel__grid {
      display: grid;
      grid-template-columns: 90px minmax(0, 1fr);
      gap: var(--space-2) var(--space-4);
    }

    .nuxy-properties-panel__label {
      opacity: 0.5;
      font-size: var(--font-xs);
      padding-top: var(--space-1);
    }

    .nuxy-properties-panel__value {
      color: var(--text-primary, rgba(255, 255, 255, 0.85));
      min-width: 0;
      overflow-wrap: anywhere;
      display: -webkit-box;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: var(--_max-lines, 3);
      line-clamp: var(--_max-lines, 3);
      overflow: hidden;
    }
  `

  @property({ type: String })
  declare title: string
  @property({ type: String })
  declare rows: string
  /** Max visible lines per value before it is cut with an ellipsis (full value shows on hover). */
  @property({ type: Number, attribute: 'max-lines' })
  declare maxLines: number

  constructor() {
    super()
    this.maxLines = 3
  }

  protected updated(): void {
    const n = Number.isFinite(this.maxLines) && this.maxLines > 0 ? Math.floor(this.maxLines) : 3
    this.style.setProperty('--_max-lines', String(n))
  }

  render(): TemplateResult {
    const rows = parseRows(this.rows)

    return html`
      ${this.title ? html`<div class="nuxy-properties-panel__title">${this.title}</div>` : nothing}
      <div class="nuxy-properties-panel__grid">
        ${rows.map(
          (row) => html`
            <div class="nuxy-properties-panel__label">${row.label}</div>
            <div class="nuxy-properties-panel__value" title=${row.value}>${row.value}</div>
          `
        )}
      </div>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-properties-panel': NuxyPropertiesPanelElement
  }
}
