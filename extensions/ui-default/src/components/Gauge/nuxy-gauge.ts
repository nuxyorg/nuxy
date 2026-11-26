import { LitElement, html, css, nothing, customElement, property } from '@nuxyorg/core'
import type { TemplateResult } from '@nuxyorg/core'
import {
  GAUGE_SVG_ROTATE_DEG,
  gaugeFillDash,
  gaugePoint,
  gaugeProgress,
  gaugeTrackDash,
} from './gauge-geometry.ts'

const numAttr = {
  fromAttribute(raw: string | null): number | null {
    if (raw === null || raw.trim() === '') return null
    const n = Number(raw)
    return Number.isFinite(n) ? n : null
  },
}

/**
 * Speedometer-style arc gauge (bottom-left → top → bottom-right).
 *
 * Track and fill share one circle + stroke-dasharray so they cannot drift apart.
 *
 * - `value` / `min` / `max`: primary fill + thumb position
 * - `secondary`: optional marker on the track (e.g. current temperature)
 * - Default slot: centered label inside the arc
 * - `actions` slot: controls in the bottom gap (− / +)
 * - `color`: CSS color or theme token (`--control-accent`)
 */
@customElement('nuxy-gauge')
export class NuxyGaugeElement extends LitElement {
  static styles = css`
    :host {
      display: inline-block;
      position: relative;
      box-sizing: border-box;
      color: inherit;
      line-height: 0;
    }

    .nuxy-gauge__svg {
      display: block;
      width: 100%;
      height: 100%;
      overflow: visible;
    }

    .nuxy-gauge__track {
      fill: none;
      stroke: color-mix(in srgb, var(--text-primary) 14%, transparent);
      stroke-linecap: round;
    }

    .nuxy-gauge__fill {
      fill: none;
      stroke: var(--nuxy-gauge-color, var(--control-accent));
      stroke-linecap: round;
      transition: stroke-dasharray var(--motion-duration-normal) var(--motion-ease-standard);
    }

    .nuxy-gauge__thumb {
      fill: var(--syntax-variable);
      stroke: color-mix(in srgb, var(--bg-base) 35%, transparent);
      stroke-width: 1;
      transition:
        cx var(--motion-duration-normal) var(--motion-ease-standard),
        cy var(--motion-duration-normal) var(--motion-ease-standard);
    }

    .nuxy-gauge__secondary {
      fill: color-mix(in srgb, var(--text-primary) 55%, transparent);
      transition:
        cx var(--motion-duration-normal) var(--motion-ease-standard),
        cy var(--motion-duration-normal) var(--motion-ease-standard);
    }

    .nuxy-gauge__center {
      position: absolute;
      inset: 24% 20% 32%;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      text-align: center;
      pointer-events: none;
      min-width: 0;
      line-height: 1.15;
    }

    .nuxy-gauge__actions {
      position: absolute;
      left: 50%;
      bottom: 6%;
      transform: translateX(-50%);
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 20px;
      pointer-events: auto;
      line-height: normal;
    }

    .nuxy-gauge__actions:empty {
      display: none;
    }
  `

  @property({ type: Number })
  declare value: number

  @property({ type: Number })
  declare min: number

  @property({ type: Number })
  declare max: number

  /** Optional second marker on the arc (e.g. room temperature). */
  @property({ type: Number, converter: numAttr })
  declare secondary: number | null

  @property({ type: Number })
  declare size: number

  @property({ type: Number, attribute: 'stroke-width' })
  declare strokeWidth: number

  /** CSS color or `--token` name. */
  @property({ type: String })
  declare color: string

  @property({ type: String })
  declare label: string

  connectedCallback(): void {
    super.connectedCallback()
    if (!this.hasAttribute('role')) this.setAttribute('role', 'meter')
  }

  willUpdate(): void {
    if (this.value === undefined || Number.isNaN(this.value as number)) this.value = 0
    if (this.min === undefined || Number.isNaN(this.min as number)) this.min = 0
    if (this.max === undefined || Number.isNaN(this.max as number)) this.max = 100
    if (this.size === undefined || !(this.size > 0)) this.size = 180
    if (this.strokeWidth === undefined || !(this.strokeWidth > 0)) this.strokeWidth = 12
    if (this.secondary === undefined) this.secondary = null
    if (this.color === undefined) this.color = ''
    if (this.label === undefined) this.label = ''
  }

  updated(): void {
    const size = this.size || 180
    this.style.width = `${size}px`
    this.style.height = `${size}px`

    const color = (this.color || '').trim()
    if (color.startsWith('--')) {
      this.style.setProperty('--nuxy-gauge-color', `var(${color})`)
    } else if (color) {
      this.style.setProperty('--nuxy-gauge-color', color)
    } else {
      this.style.removeProperty('--nuxy-gauge-color')
    }

    this.setAttribute('aria-valuemin', String(this.min))
    this.setAttribute('aria-valuemax', String(this.max))
    this.setAttribute('aria-valuenow', String(this.value))
    if (this.label) this.setAttribute('aria-label', this.label)
  }

  render(): TemplateResult {
    const size = this.size || 180
    const stroke = this.strokeWidth || 12
    const pad = stroke / 2 + 2
    const cx = size / 2
    const cy = size / 2
    const radius = Math.max(1, size / 2 - pad)
    const progress = gaugeProgress(this.value, this.min, this.max)
    const track = gaugeTrackDash(radius)
    const fill = gaugeFillDash(radius, progress)
    const thumb = gaugePoint(cx, cy, radius, progress)
    const thumbR = Math.max(5, stroke * 0.5)
    const rotate = `rotate(${GAUGE_SVG_ROTATE_DEG} ${cx} ${cy})`

    const hasSecondary =
      this.secondary != null && Number.isFinite(this.secondary) && this.max > this.min
    const secondaryProgress = hasSecondary
      ? gaugeProgress(this.secondary as number, this.min, this.max)
      : 0
    const secondary = hasSecondary ? gaugePoint(cx, cy, radius, secondaryProgress) : null
    const secondaryR = Math.max(2.5, stroke * 0.28)

    return html`
      <svg
        class="nuxy-gauge__svg"
        width=${size}
        height=${size}
        viewBox=${`0 0 ${size} ${size}`}
        aria-hidden="true"
      >
        <circle
          class="nuxy-gauge__track"
          cx=${cx}
          cy=${cy}
          r=${radius}
          stroke-width=${stroke}
          stroke-dasharray=${`${track.dash} ${track.gap}`}
          transform=${rotate}
        ></circle>
        ${progress > 0
          ? html`<circle
              class="nuxy-gauge__fill"
              cx=${cx}
              cy=${cy}
              r=${radius}
              stroke-width=${stroke}
              stroke-dasharray=${`${fill.dash} ${fill.gap}`}
              transform=${rotate}
            ></circle>`
          : nothing}
        ${secondary
          ? html`<circle
              class="nuxy-gauge__secondary"
              cx=${secondary.x}
              cy=${secondary.y}
              r=${secondaryR}
            ></circle>`
          : nothing}
        <circle class="nuxy-gauge__thumb" cx=${thumb.x} cy=${thumb.y} r=${thumbR}></circle>
      </svg>
      <div class="nuxy-gauge__center"><slot></slot></div>
      <div class="nuxy-gauge__actions"><slot name="actions"></slot></div>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-gauge': NuxyGaugeElement
  }
}
