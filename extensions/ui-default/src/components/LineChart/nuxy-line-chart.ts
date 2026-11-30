import { LitElement, html, css, customElement, property } from '@nuxyorg/core'
import type { TemplateResult } from '@nuxyorg/core'
import '../Sparkline/nuxy-sparkline.ts'

/**
 * Larger history chart built on `<nuxy-sparkline>` with axis labels and a
 * cursor readout (Spec 06). Gaps in `values` break the line.
 */
@customElement('nuxy-line-chart')
export class NuxyLineChartElement extends LitElement {
  static styles = css`
    :host {
      display: block;
      width: 100%;
    }
    .chart {
      height: var(--line-chart-height, 140px);
    }
    .meta {
      display: flex;
      justify-content: space-between;
      gap: 8px;
      margin-top: 6px;
      font-size: 0.8em;
      opacity: 0.8;
    }
  `

  @property({ attribute: false })
  declare values: (number | null)[]
  @property({ type: Number })
  declare cursor: number
  @property({ type: String })
  declare label: string
  @property({ type: String })
  declare unit: string

  constructor() {
    super()
    this.values = []
    this.cursor = -1
    this.label = ''
    this.unit = ''
  }

  render(): TemplateResult {
    const nums = this.values.filter((v): v is number => v != null && Number.isFinite(v))
    const min = nums.length ? Math.min(...nums) : null
    const max = nums.length ? Math.max(...nums) : null
    const idx =
      this.cursor >= 0 ? Math.min(this.values.length - 1, this.cursor) : this.values.length - 1
    const cur = this.values[idx]
    const fmt = (n: number | null | undefined) =>
      n == null || !Number.isFinite(n) ? '—' : `${n.toFixed(1)}${this.unit ? ` ${this.unit}` : ''}`
    return html`
      <nuxy-sparkline
        class="chart"
        .values=${this.values}
        .points=${Math.max(2, this.values.length)}
        .min=${min}
        .max=${max}
        fill
        label=${this.label}
      ></nuxy-sparkline>
      <div class="meta" aria-live="polite">
        <span>${fmt(min)} – ${fmt(max)}</span>
        <span>${fmt(cur)}</span>
      </div>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-line-chart': NuxyLineChartElement
  }
}
