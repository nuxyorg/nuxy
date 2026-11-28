/**
 * The score ring shared by the one-shot measuring tools (PC Health, Network Doctor, Speed Test):
 * a grade-colored <nuxy-circular-progress> with a glowing core (live % while running, a grade
 * icon when done) and the big score below it.
 */
import { html, nothing, ref, type RefOrCallback, type TemplateResult } from '@nuxyorg/core'
import type { DiagGrade } from './diag-summary.ts'
import { Motion, animate } from './motion.ts'

export const SCORE_RING_SIZE = 148
const ICON_SIZE = 44

export const SCORE_RING_RUNNING_COLOR = '--syntax-operator'

/** Ring color, tag variant and center icon per grade: green → amber → red. */
const GRADE_LOOK: Record<DiagGrade, { color: string; variant: string; icon: string }> = {
  great: { color: '--syntax-green', variant: 'green', icon: 'check' },
  good: {
    color: 'color-mix(in srgb, var(--syntax-green) 55%, var(--syntax-constant))',
    variant: 'green',
    icon: 'check',
  },
  average: { color: '--syntax-constant', variant: 'orange', icon: 'warning' },
  poor: { color: '--syntax-orange', variant: 'red', icon: 'alert-circle' },
  offline: { color: '--syntax-invalid', variant: 'red', icon: 'wifi-off' },
}

export interface ScoreRingLook {
  /** CSS custom property name (`--x`), a CSS color, or '' for the accent. */
  color: string
  /** `idle` | `running` | the grade. */
  mark: string
  /** <nuxy-tag> variant. */
  variant: string
}

export function scoreRingLook(grade: DiagGrade | null, running: boolean): ScoreRingLook {
  if (grade)
    return { color: GRADE_LOOK[grade].color, mark: grade, variant: GRADE_LOOK[grade].variant }
  if (running) return { color: SCORE_RING_RUNNING_COLOR, mark: 'running', variant: 'blue' }
  return { color: '', mark: 'idle', variant: '' }
}

export const SCORE_RING_STYLES = html`<style>
  .score-ring {
    --score-ring-color: var(--control-accent);
    color: var(--score-ring-color);
  }
  .score-ring__core {
    display: flex;
    align-items: center;
    justify-content: center;
    width: ${SCORE_RING_SIZE - 34}px;
    height: ${SCORE_RING_SIZE - 34}px;
    border-radius: 50%;
    background: radial-gradient(
      circle,
      color-mix(in srgb, var(--score-ring-color) 16%, transparent) 0%,
      color-mix(in srgb, var(--score-ring-color) 4%, transparent) 70%
    );
    transition: background var(--motion-duration-moderate) var(--motion-ease-standard);
  }
  .score-ring__core nuxy-icon {
    filter: drop-shadow(0 0 10px color-mix(in srgb, var(--score-ring-color) 55%, transparent));
  }
  .score-ring__pct {
    font-size: var(--font-lg);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .score-ring__score {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-1);
  }
  .score-ring__label {
    font-size: var(--font-xs);
    font-weight: 600;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--text-secondary);
  }
  .score-ring__max {
    margin-inline-start: 2px;
    font-size: var(--font-sm);
    font-weight: 500;
    color: var(--text-secondary);
  }
  .score-ring__value {
    font-size: 2.25rem;
    font-weight: 700;
    line-height: 1;
    font-variant-numeric: tabular-nums;
    color: var(--score-ring-color);
    transition: color var(--motion-duration-moderate) var(--motion-ease-standard);
  }
</style>`

export interface ScoreRingOptions {
  look: ScoreRingLook
  /** Ring fill, 0…100. */
  percent: number
  /** Icon in the core before any run. */
  idleIcon: string
  /** Small caps label above the big value. */
  label: string
  value: string
  /** Show the `/100` suffix (a finished score). */
  showMax: boolean
  ariaLabel: string
  tagText: string
  coreRef: RefOrCallback
  /** Lines under the tag (verdict, advice). */
  extra?: TemplateResult | typeof nothing
}

export function renderScoreRing(o: ScoreRingOptions): TemplateResult {
  const { color, mark, variant } = o.look
  const cssColor = color.startsWith('--') ? `var(${color})` : color
  return html`
    <div
      class="score-ring"
      style="box-sizing:border-box;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:var(--space-3);min-height:100%;margin-block:auto;padding:var(--space-4);text-align:center;${cssColor
        ? `--score-ring-color:${cssColor}`
        : ''}"
    >
      <nuxy-circular-progress
        value=${String(o.percent)}
        size=${String(SCORE_RING_SIZE)}
        stroke-width="7"
        color=${color}
        aria-label=${o.ariaLabel}
      >
        <div class="score-ring__core" data-mark=${mark} ${ref(o.coreRef)}>
          ${renderCenter(mark, o)}
        </div>
      </nuxy-circular-progress>
      <div class="score-ring__score">
        <span class="score-ring__label">${o.label}</span>
        <span class="score-ring__value"
          >${o.value}${o.showMax ? html`<span class="score-ring__max">/100</span>` : nothing}</span
        >
      </div>
      <nuxy-tag variant=${variant}>${o.tagText}</nuxy-tag>
      ${o.extra ?? nothing}
    </div>
  `
}

function renderCenter(mark: string, o: ScoreRingOptions): TemplateResult {
  if (mark === 'running') {
    return html`<span class="score-ring__pct">${Math.round(o.percent)}%</span>`
  }
  if (mark === 'idle') {
    return html`<nuxy-icon name=${o.idleIcon} size=${String(ICON_SIZE)} opacity="0.4"></nuxy-icon>`
  }
  return html`<nuxy-icon
    name=${GRADE_LOOK[mark as DiagGrade].icon}
    size=${String(ICON_SIZE)}
    opacity="1"
    stroke-width="2.25"
  ></nuxy-icon>`
}

/** Pops the core in once whenever a new verdict appears. Call `update()` from `updated()`. */
export class ScoreRingPop {
  private lastMark = ''

  update(core: HTMLElement | undefined): void {
    const mark = core?.dataset.mark ?? ''
    if (mark === this.lastMark) return
    const pop = this.lastMark !== '' && mark !== 'running' && mark !== 'idle'
    this.lastMark = mark
    if (pop && core) {
      animate(
        core,
        [
          { transform: 'scale(0.6)', opacity: 0 },
          { transform: 'scale(1.08)', opacity: 1, offset: 0.7 },
          { transform: 'scale(1)', opacity: 1 },
        ],
        { duration: Motion.duration.moderate * 2, easing: Motion.ease.out }
      )
    }
  }
}
