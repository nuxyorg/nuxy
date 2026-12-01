import { LitElement, html, css, nothing, customElement, property, svg } from '@nuxyorg/core'
import type { TemplateResult } from '@nuxyorg/core'

/** Default history length: one minute at one sample per second. */
export const SPARKLINE_POINTS = 60

/** Height of the drawing in viewBox units; the SVG stretches to the element's box. */
const H = 100

export interface SparklineScale {
  /** Bottom of the scale; default: the smallest value shown. */
  min?: number | null
  /** Top of the scale; default: the largest value shown. */
  max?: number | null
  /** History length (x positions); default 60. */
  points?: number
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/**
 * `points` strings for the SVG polylines: the last `points` values, right-aligned (a short
 * history grows from the right edge), scaled into 0..100 with y = 0 at the top. A missing
 * value (null, NaN) breaks the line, so each run of values is its own segment.
 */
export function sparklineSegments(
  values: readonly (number | null | undefined)[],
  scale: SparklineScale = {}
): string[] {
  const n = Math.max(2, Math.floor(scale.points ?? SPARKLINE_POINTS))
  const shown = values.slice(-n)
  const nums = shown.filter(finite)
  if (nums.length === 0) return []
  const lo = finite(scale.min) ? scale.min : Math.min(...nums)
  const hi = finite(scale.max) ? scale.max : Math.max(...nums)
  const span = hi - lo
  const offset = n - shown.length
  const y = (v: number) => {
    if (span <= 0) return H / 2
    const t = Math.min(1, Math.max(0, (v - lo) / span))
    return Math.round((1 - t) * H * 100) / 100
  }
  const segments: string[] = []
  let cur: string[] = []
  shown.forEach((v, i) => {
    if (!finite(v)) {
      if (cur.length) segments.push(cur.join(' '))
      cur = []
      return
    }
    cur.push(`${offset + i},${y(v)}`)
  })
  if (cur.length) segments.push(cur.join(' '))
  return segments
}

/** Closes a segment down to the baseline, for the filled area. */
function areaOf(segment: string): string {
  const pts = segment.split(' ')
  const x0 = pts[0].split(',')[0]
  const x1 = pts[pts.length - 1].split(',')[0]
  return `${x0},${H} ${segment} ${x1},${H}`
}

/** Values from the `values` attribute: a JSON array; anything else is an empty history. */
const valuesConverter = {
  fromAttribute(raw: string | null): (number | null)[] {
    if (!raw) return []
    try {
      const parsed = JSON.parse(raw) as unknown
      return Array.isArray(parsed) ? parsed.map((v) => (finite(v) ? v : null)) : []
    } catch {
      return []
    }
  },
}

const numberOrNull = {
  fromAttribute(raw: string | null): number | null {
    if (raw === null || raw.trim() === '') return null
    const n = Number(raw)
    return Number.isFinite(n) ? n : null
  },
}

/**
 * A small inline line chart of a value's recent history (CPU %, a transfer rate): an SVG
 * polyline that stretches to the element's box, drawn in a theme token.
 *
 * - `values`: numbers, oldest first (property, or a JSON array attribute). Only the last
 *   `points` (default 60) are drawn, right-aligned; `null` breaks the line.
 * - `min` / `max`: the scale; each defaults to the smallest / largest value shown.
 * - `color`: a theme token name (`--syntax-green`); default `--control-accent`.
 * - `fill`: also shade the area under the line.
 * - `label`: accessible name (the element is `role="img"`).
 *
 * Size it with CSS (`width`, `height`); the default is the full width and 24 px high.
 */
@customElement('nuxy-sparkline')
export class NuxySparklineElement extends LitElement {
  static styles = css`
    :host {
      display: block;
      width: 100%;
      height: var(--sparkline-height, 24px);
      color: var(--sparkline-color, var(--control-accent));
    }

    svg {
      display: block;
      width: 100%;
      height: 100%;
      overflow: visible;
    }

    polyline {
      fill: none;
      stroke: currentColor;
      stroke-width: 1.5px;
      stroke-linejoin: round;
      stroke-linecap: round;
      vector-effect: non-scaling-stroke;
    }

    polygon {
      fill: currentColor;
      opacity: 0.15;
      stroke: none;
    }
  `

  @property({ converter: valuesConverter })
  declare values: (number | null)[]
  @property({ converter: numberOrNull })
  declare min: number | null
  @property({ converter: numberOrNull })
  declare max: number | null
  @property({ type: Number })
  declare points: number
  @property({ type: String })
  declare color: string
  @property({ type: Boolean })
  declare fill: boolean
  @property({ type: String })
  declare label: string

  constructor() {
    super()
    this.values = []
    this.min = null
    this.max = null
    this.points = SPARKLINE_POINTS
    this.color = ''
    this.fill = false
    this.label = ''
  }

  connectedCallback(): void {
    super.connectedCallback()
    this.setAttribute('role', 'img')
  }

  updated(): void {
    if (this.label) this.setAttribute('aria-label', this.label)
    else this.removeAttribute('aria-label')
    const token = typeof this.color === 'string' ? this.color.trim() : ''
    if (/^--[\w-]+$/.test(token)) this.style.setProperty('--sparkline-color', `var(${token})`)
    else this.style.removeProperty('--sparkline-color')
  }

  render(): TemplateResult {
    const n = Math.max(2, Math.floor(this.points || SPARKLINE_POINTS))
    const segments = sparklineSegments(Array.isArray(this.values) ? this.values : [], {
      min: this.min,
      max: this.max,
      points: n,
    })
    return html`<svg
      viewBox=${`0 0 ${n - 1} ${H}`}
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
    >
      ${this.fill ? segments.map((s) => svg`<polygon points=${areaOf(s)}></polygon>`) : nothing}
      ${segments.map((s) => svg`<polyline points=${s}></polyline>`)}
    </svg>`
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-sparkline': NuxySparklineElement
  }
}
