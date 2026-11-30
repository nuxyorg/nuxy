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
    .stack {
      position: relative;
    }
    .chart {
      height: var(--line-chart-height, 140px);
    }
    .compare {
      position: absolute;
      inset: 0;
      opacity: 0.35;
      pointer-events: none;
    }
    .bars {
      display: flex;
      align-items: flex-end;
      gap: 1px;
      width: 100%;
    }
    .bar {
      flex: 1;
      min-width: 1px;
      background: var(--accent);
      opacity: 0.75;
      border-radius: 1px 1px 0 0;
    }
    .bar--cursor {
      opacity: 1;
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
  /** Faint previous-period overlay (Spec 06 compare). */
  @property({ attribute: false })
  declare compareValues: (number | null)[]
  @property({ type: Number })
  declare cursor: number
  @property({ type: String })
  declare label: string
  @property({ type: String })
  declare unit: string
  /** `bars` for energy totals (total_increasing). */
  @property({ type: String })
  declare mode: 'line' | 'bars'

  constructor() {
    super()
    this.values = []
    this.compareValues = []
    this.cursor = -1
    this.label = ''
    this.unit = ''
    this.mode = 'line'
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
    const chart =
      this.mode === 'bars'
        ? this.renderBars(min, max)
        : html`<nuxy-sparkline
            class="chart"
            .values=${this.values}
            .points=${Math.max(2, this.values.length)}
            .min=${min}
            .max=${max}
            fill
            label=${this.label}
          ></nuxy-sparkline>`
    const compare =
      this.compareValues.length > 0
        ? html`<nuxy-sparkline
            class="chart compare"
            .values=${this.compareValues}
            .points=${Math.max(2, this.compareValues.length)}
            .min=${min}
            .max=${max}
            label=${this.label}
          ></nuxy-sparkline>`
        : null
    return html`
      <div class="stack">${compare} ${chart}</div>
      <div class="meta" aria-live="polite">
        <span>${fmt(min)} – ${fmt(max)}</span>
        <span>${fmt(cur)}</span>
      </div>
    `
  }

  private renderBars(min: number | null, max: number | null): TemplateResult {
    const lo = min ?? 0
    const hi = max ?? 1
    const span = hi - lo || 1
    return html`<div class="bars chart" role="img" aria-label=${this.label}>
      ${this.values.map((v, i) => {
        const h = v == null || !Number.isFinite(v) ? 0 : Math.max(2, ((v - lo) / span) * 100)
        return html`<span
          class="bar ${i === this.cursor ? 'bar--cursor' : ''}"
          style="height:${h}%"
        ></span>`
      })}
    </div>`
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-line-chart': NuxyLineChartElement
  }
}
