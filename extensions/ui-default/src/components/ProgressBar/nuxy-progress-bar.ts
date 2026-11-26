import { LitElement, html, css, nothing, customElement, property } from '@nuxyorg/core'
import type { TemplateResult } from '@nuxyorg/core'
import { parseNum } from '../../utils/parse.ts'

interface Segment {
  value: number
  /** null = size unknown (indeterminate). */
  max: number | null
  /** CSS color for the fill; null = next color from SEGMENT_PALETTE. */
  color: string | null
}

/** Default segment colors, cycled: theme tokens, so every theme stays consistent. */
const SEGMENT_PALETTE = [
  'var(--control-accent)',
  'var(--syntax-function)',
  'var(--syntax-constant)',
  'var(--syntax-tag)',
  'var(--syntax-string)',
  'var(--syntax-green)',
]

/**
 * A segment `color`: a token name such as `--syntax-green` (wrapped in var()), or a plain CSS color
 * (`#hex`, `rgb(…)`, a name). Anything that could close the declaration is dropped.
 */
function segmentColor(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const c = raw.trim()
  if (/^--[\w-]+$/.test(c)) return `var(${c})`
  if (/^[#\w(),.%\s-]+$/.test(c)) return c
  return null
}

/** `segments` attribute: a JSON array of `{ value, max, color? }`; anything else means no segments. */
function parseSegments(raw: string | null | undefined): Segment[] | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed) || parsed.length === 0) return null
    return parsed.map((s: { value?: unknown; max?: unknown; color?: unknown }) => ({
      value: typeof s?.value === 'number' ? s.value : 0,
      max: typeof s?.max === 'number' && s.max > 0 ? s.max : null,
      color: segmentColor(s?.color),
    }))
  } catch {
    return null
  }
}

/** Fill of one segment in percent (0 for an indeterminate one). */
function segmentPct(s: Segment): number {
  return s.max === null ? 0 : Math.min(100, Math.max(0, (s.value / s.max) * 100))
}

@customElement('nuxy-progress-bar')
export class NuxyProgressBarElement extends LitElement {
  static styles = css`
    :host {
      display: flex;
      flex-direction: column;
      gap: var(--space-1);
      width: 100%;
    }

    .nuxy-progress__header {
      display: flex;
      justify-content: space-between;
      font-size: var(--font-xs);
      color: var(--text-muted);
    }

    .nuxy-progress__track {
      width: 100%;
      height: 6px;
      background: var(--surface-inset);
      border-radius: var(--radius-xl);
      overflow: hidden;
    }

    .nuxy-progress__track--sm {
      height: 3px;
    }
    .nuxy-progress__track--md {
      height: 6px;
    }
    .nuxy-progress__track--lg {
      height: 10px;
    }

    .nuxy-progress__fill {
      height: 100%;
      border-radius: var(--radius-xl);
      background: var(--control-accent);
      transition: width var(--motion-duration-moderate) var(--motion-ease-standard);
    }

    /* Snap width changes (e.g. switching list selection) — no fill/drain animation. */
    :host([instant]) .nuxy-progress__fill {
      transition: none;
    }

    .nuxy-progress__segments {
      display: flex;
      gap: 2px;
      width: 100%;
    }

    .nuxy-progress__segment {
      flex: 1;
      min-width: 0;
    }

    .nuxy-progress__segment .nuxy-progress__fill {
      background: var(--segment-color, var(--control-accent));
    }

    .nuxy-progress__fill--indeterminate {
      width: 40% !important;
      animation: nuxy-progress-indeterminate 1.4s ease infinite;
    }

    :host-context(:root[data-animations='off']) .nuxy-progress__fill--indeterminate,
    :host-context(:root[data-animations='reduced']) .nuxy-progress__fill--indeterminate {
      animation: none;
    }

    @keyframes nuxy-progress-indeterminate {
      0% {
        transform: translateX(-100%);
      }
      100% {
        transform: translateX(350%);
      }
    }
  `

  @property({ type: Number })
  declare value: number | undefined
  @property({ type: Number })
  declare max: number
  @property({ type: String })
  declare size: string
  @property({ type: String })
  declare label: string
  @property({ attribute: 'show-value', type: Boolean })
  declare showValue: boolean
  /**
   * When set, width updates apply immediately (no var(--motion-duration-moderate) var(--motion-ease-standard) fill animation).
   * Use when the same bar is reused for different values (list selection).
   */
  @property({ type: Boolean, reflect: true })
  declare instant: boolean
  /**
   * JSON `[{ value, max, color? }]`: one equal-width section per part, each filled on
   * its own. Each part gets its own color (`color`, else the next theme palette color).
   */
  @property({ type: String })
  declare segments: string

  private get parsedSegments(): Segment[] | null {
    return parseSegments(this.segments ?? this.getAttribute('segments'))
  }

  connectedCallback(): void {
    super.connectedCallback()
    this.setAttribute('role', 'progressbar')
    this.setAttribute('aria-valuemin', '0')
    this.setAttribute('aria-valuemax', '100')
  }

  updated(): void {
    const segments = this.parsedSegments
    if (segments) {
      const total = segments.reduce((sum, s) => sum + segmentPct(s), 0) / segments.length
      this.setAttribute('aria-valuenow', String(Math.round(total)))
      return
    }
    const indeterminate = !this.hasAttribute('value') && this.value === undefined
    const max = this.max
    const rawValue = this.value ?? 0
    const pct = indeterminate ? 0 : Math.min(100, Math.max(0, (rawValue / max) * 100))

    if (indeterminate) {
      this.removeAttribute('aria-valuenow')
    } else {
      this.setAttribute('aria-valuenow', String(Math.round(pct)))
    }
  }

  render(): TemplateResult {
    const indeterminate = !this.hasAttribute('value') && this.value === undefined
    const max = this.max
    const rawValue = this.value ?? parseNum(this.getAttribute('value'), 0) ?? 0
    const pct = indeterminate ? 0 : Math.min(100, Math.max(0, (rawValue / max) * 100))
    const size = this.size
    const label = this.label || this.getAttribute('label') || ''
    const showValue = this.showValue || this.hasAttribute('show-value')

    const showHeader = Boolean(label) || (showValue && !indeterminate)
    const fillClass = [
      'nuxy-progress__fill',
      indeterminate ? 'nuxy-progress__fill--indeterminate' : '',
    ]
      .filter(Boolean)
      .join(' ')

    const segments = this.parsedSegments
    if (segments) {
      return html`
        ${label ? html`<div class="nuxy-progress__header"><span>${label}</span></div>` : nothing}
        <div class="nuxy-progress__segments">
          ${segments.map(
            (s, i) => html`
              <div
                class=${`nuxy-progress__track nuxy-progress__track--${size} nuxy-progress__segment`}
              >
                <div
                  class=${s.max === null
                    ? 'nuxy-progress__fill nuxy-progress__fill--indeterminate'
                    : 'nuxy-progress__fill'}
                  style=${`--segment-color:${s.color ?? SEGMENT_PALETTE[i % SEGMENT_PALETTE.length]};${
                    s.max === null ? '' : `width:${segmentPct(s)}%`
                  }`}
                ></div>
              </div>
            `
          )}
        </div>
      `
    }

    return html`
      ${showHeader
        ? html`
            <div class="nuxy-progress__header">
              ${label ? html`<span>${label}</span>` : nothing}
              ${showValue && !indeterminate ? html`<span>${Math.round(pct)}%</span>` : nothing}
            </div>
          `
        : nothing}
      <div class=${`nuxy-progress__track nuxy-progress__track--${size}`}>
        <div class=${fillClass} style=${indeterminate ? '' : `width:${pct}%`}></div>
      </div>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-progress-bar': NuxyProgressBarElement
  }
}
