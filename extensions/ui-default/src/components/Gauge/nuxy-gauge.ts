import { LitElement, html, svg, css, nothing, customElement, property, ref } from '@nuxyorg/core'
import type { TemplateResult } from '@nuxyorg/core'
import {
  GAUGE_SVG_ROTATE_DEG,
  gaugeFillPath,
  gaugePoint,
  gaugeProgress,
  gaugeTrackDash,
  ProgressTween,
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
 * Track is a dashed circle; fill is an arc path to the thumb so they stay aligned.
 *
 * - `value` / `min` / `max`: primary fill + thumb position
 * - `secondary`: optional marker on the track (e.g. current temperature)
 * - Default slot: centered label inside the arc
 * - `actions` slot: controls in the bottom gap (− / +)
 * - `color`: CSS color or theme token (`--control-accent`)
 * - Hosts can set `--nuxy-gauge-color` for the fill stroke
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
      /* Hosts can tint the track (e.g. focus / editing) via --nuxy-gauge-track. */
      stroke: var(--nuxy-gauge-track, color-mix(in srgb, var(--text-primary) 14%, transparent));
      stroke-linecap: round;
      transition: stroke var(--motion-duration-normal) var(--motion-ease-standard);
    }

    .nuxy-gauge__fill {
      fill: none;
      stroke: var(--nuxy-gauge-color, var(--control-accent));
      stroke-linecap: round;
      stroke-width: var(--nuxy-gauge-stroke-width, 12px);
    }

    .nuxy-gauge__thumb {
      fill: var(--syntax-variable);
      stroke: color-mix(in srgb, var(--bg-base) 35%, transparent);
      stroke-width: 1;
    }

    .nuxy-gauge__secondary {
      fill: color-mix(in srgb, var(--text-primary) 55%, transparent);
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

  /** Value and secondary marker animate along the arc (see ProgressTween). */
  private _progress = new ProgressTween()
  private _secondary = new ProgressTween()
  private _frame = 0
  private _thumb: Element | null = null
  private thumbRef = (el: Element | undefined): void => {
    this._thumb = el ?? null
  }

  /** Screen box of the value thumb — for external focus rings. */
  getThumbClientRect(): DOMRect | null {
    if (!this._thumb) return null
    return this._thumb.getBoundingClientRect()
  }

  connectedCallback(): void {
    super.connectedCallback()
    if (!this.hasAttribute('role')) this.setAttribute('role', 'meter')
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    if (this._frame) cancelAnimationFrame(this._frame)
    this._frame = 0
  }

  /** `--motion-duration-moderate` in ms (0 when animations are off). */
  private motionMs(): number {
    const raw =
      typeof getComputedStyle === 'function'
        ? getComputedStyle(this).getPropertyValue('--motion-duration-moderate').trim()
        : ''
    if (!raw) return 200
    const n = parseFloat(raw)
    if (!Number.isFinite(n)) return 200
    return raw.endsWith('ms') ? n : raw.endsWith('s') ? n * 1000 : n
  }

  private scheduleFrame(): void {
    if (this._frame || typeof requestAnimationFrame !== 'function') return
    this._frame = requestAnimationFrame(() => {
      this._frame = 0
      this.requestUpdate()
    })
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

    const now = performance.now()
    const ms = this.motionMs()
    this._progress.retarget(gaugeProgress(this.value, this.min, this.max), now, ms)
    if (this.secondary != null && Number.isFinite(this.secondary) && this.max > this.min) {
      this._secondary.retarget(gaugeProgress(this.secondary, this.min, this.max), now, ms)
    }
  }

  updated(): void {
    const size = this.size || 180
    const stroke = this.strokeWidth || 12
    this.style.width = `${size}px`
    this.style.height = `${size}px`
    this.style.setProperty('--nuxy-gauge-stroke-width', `${stroke}px`)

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

    // Tell hosts (e.g. a focus ring on the thumb) the thumb moved this frame.
    const now = performance.now()
    const animating =
      !this._progress.done(now) ||
      (this.secondary != null &&
        Number.isFinite(this.secondary) &&
        this.max > this.min &&
        !this._secondary.done(now))
    if (animating) {
      this.dispatchEvent(new Event('nuxy-gauge-frame', { bubbles: true, composed: true }))
    }
  }

  render(): TemplateResult {
    const size = this.size || 180
    const stroke = this.strokeWidth || 12
    const pad = stroke / 2 + 2
    const cx = size / 2
    const cy = size / 2
    const radius = Math.max(1, size / 2 - pad)
    const now = performance.now()
    const progress = this._progress.valueAt(now)
    const track = gaugeTrackDash(radius)
    const fillPath = gaugeFillPath(cx, cy, radius, progress)
    const thumb = gaugePoint(cx, cy, radius, progress)
    const thumbR = Math.max(5, stroke * 0.5)
    const rotate = `rotate(${GAUGE_SVG_ROTATE_DEG} ${cx} ${cy})`

    const hasSecondary =
      this.secondary != null && Number.isFinite(this.secondary) && this.max > this.min
    const secondaryProgress = hasSecondary ? this._secondary.valueAt(now) : 0
    if (!this._progress.done(now) || (hasSecondary && !this._secondary.done(now))) {
      this.scheduleFrame()
    }
    const secondary = hasSecondary ? gaugePoint(cx, cy, radius, secondaryProgress) : null
    const secondaryR = Math.max(2.5, stroke * 0.28)

    // Conditional parts inside <svg> use svg``: html`` creates HTML-namespace
    // <path>/<circle> elements that never paint.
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
        ${fillPath ? svg`<path class="nuxy-gauge__fill" d=${fillPath}></path>` : nothing}
        ${secondary
          ? svg`<circle
              class="nuxy-gauge__secondary"
              cx=${secondary.x}
              cy=${secondary.y}
              r=${secondaryR}
            ></circle>`
          : nothing}
        <circle
          class="nuxy-gauge__thumb"
          cx=${thumb.x}
          cy=${thumb.y}
          r=${thumbR}
          ${ref(this.thumbRef)}
        ></circle>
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
