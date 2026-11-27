import {
  LitElement,
  html,
  nothing,
  customElement,
  property,
  createRef,
  ref,
  type TemplateResult,
} from '@nuxyorg/core'
import type { NuxyToolElement } from '@nuxyorg/core'
import { NetworkDoctorController, type CheckRow, type Row } from './controller.ts'
import type { CheckStatus, HealthScore } from './types.ts'
import { Motion, animate } from '../shared/motion.ts'
import { DetailPanelBinding } from '../shared/detail-panel.ts'

const RING_SIZE = 148
const ICON_SIZE = 44

type Grade = HealthScore['grade']

/** Ring color, tag variant and center mark per grade: green → amber → red. */
const GRADE_LOOK: Record<Grade, { color: string; variant: string; icon: string }> = {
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

const RUNNING_COLOR = '--syntax-operator'

const STYLES = html`<style>
  nuxy-tool-network-doctor .nd-ring {
    --nd-color: var(--control-accent);
    color: var(--nd-color);
  }
  nuxy-tool-network-doctor .nd-ring__core {
    display: flex;
    align-items: center;
    justify-content: center;
    width: ${RING_SIZE - 34}px;
    height: ${RING_SIZE - 34}px;
    border-radius: 50%;
    background: radial-gradient(
      circle,
      color-mix(in srgb, var(--nd-color) 16%, transparent) 0%,
      color-mix(in srgb, var(--nd-color) 4%, transparent) 70%
    );
    transition: background var(--motion-duration-moderate) var(--motion-ease-standard);
  }
  nuxy-tool-network-doctor .nd-ring__core nuxy-icon {
    filter: drop-shadow(0 0 10px color-mix(in srgb, var(--nd-color) 55%, transparent));
  }
  nuxy-tool-network-doctor .nd-ring__pct {
    font-size: var(--font-lg);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  nuxy-tool-network-doctor .nd-score {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-1);
  }
  nuxy-tool-network-doctor .nd-score__label {
    font-size: var(--font-xs);
    font-weight: 600;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--text-secondary);
  }
  nuxy-tool-network-doctor .nd-score__max {
    margin-inline-start: 2px;
    font-size: var(--font-sm);
    font-weight: 500;
    color: var(--text-secondary);
  }
  nuxy-tool-network-doctor .nd-score__value {
    font-size: 2.25rem;
    font-weight: 700;
    line-height: 1;
    font-variant-numeric: tabular-nums;
    color: var(--nd-color);
    transition: color var(--motion-duration-moderate) var(--motion-ease-standard);
  }
</style>`

const STATUS_VARIANT: Record<CheckStatus, string> = {
  running: 'blue',
  pass: 'green',
  warn: 'orange',
  fail: 'red',
  skipped: '',
}

@customElement('nuxy-tool-network-doctor')
export class NuxyToolNetworkDoctorElement extends LitElement implements NuxyToolElement {
  protected createRenderRoot(): this {
    return this
  }

  @property({ type: String })
  declare committedQuery: string
  @property({ type: String })
  declare extensionId: string

  private controller: NetworkDoctorController | null = null
  private _query = ''

  get query(): string {
    return this._query
  }

  set query(value: string) {
    this._query = value ?? ''
  }

  connectedCallback(): void {
    super.connectedCallback()
    this.style.display = 'flex'
    this.style.flexDirection = 'column'
    this.style.flex = '1'
    this.style.minHeight = '0'
    this.controller = new NetworkDoctorController(() => this.requestUpdate())
    this.controller.connect()
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    this.detailBinding.destroy()
    this.controller?.disconnect()
    this.controller = null
  }

  /** Last mark shown in the ring, so a new verdict pops in once. */
  private lastMark = ''
  private coreRef = createRef<HTMLElement>()
  /** Right slot: measured so Enter / → only focus a panel that actually scrolls. */
  private detailBinding = new DetailPanelBinding(() => this.controller?.detailPanel)

  updated(): void {
    this.detailBinding.schedule()
    const core = this.coreRef.value
    const mark = core?.dataset.mark ?? ''
    if (mark === this.lastMark) return
    const pop = this.lastMark !== '' && mark !== 'running' && mark !== 'idle'
    this.lastMark = mark
    if (pop) {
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

  render(): TemplateResult | typeof nothing {
    const c = this.controller
    if (!c) return nothing
    const t = c.t.t
    this.style.direction = c.t.dir
    if (!c.state.loaded) {
      return html`<nuxy-loading-state message=${t('loading')}></nuxy-loading-state>`
    }
    const error = c.errorText
    return html`
      ${STYLES} ${error ? html`<nuxy-alert variant="error">${error}</nuxy-alert>` : nothing}
      <nuxy-two-panel min-scale="1/4" default-position="1/2">
        <div slot="left">${this.renderList(c)}</div>
        <div slot="right" ${ref(this.detailBinding.bind)}>${this.renderSelected(c)}</div>
      </nuxy-two-panel>
    `
  }

  private ringLook(c: NetworkDoctorController): { color: string; mark: string } {
    const run = c.state.run
    const score = run?.status === 'done' ? run.score : null
    if (score) return { color: GRADE_LOOK[score.grade].color, mark: score.grade }
    if (run?.status === 'running') return { color: RUNNING_COLOR, mark: 'running' }
    return { color: '', mark: 'idle' }
  }

  private renderRingCenter(c: NetworkDoctorController, mark: string): TemplateResult {
    if (mark === 'running') {
      return html`<span class="nd-ring__pct">${Math.round(c.percent)}%</span>`
    }
    if (mark === 'idle') {
      return html`<nuxy-icon name="globe" size=${String(ICON_SIZE)} opacity="0.4"></nuxy-icon>`
    }
    return html`<nuxy-icon
      name=${GRADE_LOOK[mark as Grade].icon}
      size=${String(ICON_SIZE)}
      opacity="1"
      stroke-width="2.25"
    ></nuxy-icon>`
  }

  private gradeVariant(c: NetworkDoctorController): string {
    const run = c.state.run
    const score = run?.status === 'done' ? run.score : null
    if (score) return GRADE_LOOK[score.grade].variant
    return run?.status === 'running' ? 'blue' : ''
  }

  /** Right panel for the summary row: the ring and the verdict. */
  private renderSummary(c: NetworkDoctorController): TemplateResult {
    return this.renderVerdict(c)
  }

  /** Right panel: whatever the selected list row is about. */
  private renderSelected(c: NetworkDoctorController): TemplateResult | typeof nothing {
    if (c.summarySelected) return this.renderSummary(c)
    if (c.historySelected) return this.panel(c.t.t('history.title'), c.historyRows)
    return this.renderDetail(c)
  }

  /** Right panel for a check row: its status and labelled values. */
  private renderDetail(c: NetworkDoctorController): TemplateResult | typeof nothing {
    const row = c.selectedRow
    if (!row) return nothing
    return this.panel(row.label, c.detailRows)
  }

  private renderVerdict(c: NetworkDoctorController): TemplateResult {
    const t = c.t.t
    const run = c.state.run
    const score = run?.status === 'done' ? run.score : null
    const variant = this.gradeVariant(c)
    const advice = c.adviceText
    const { color, mark } = this.ringLook(c)
    const cssColor = color.startsWith('--') ? `var(${color})` : color
    return html`
      <div
        class="nd-ring"
        style="box-sizing:border-box;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:var(--space-3);margin-block:auto;padding:var(--space-4);text-align:center;${cssColor
          ? `--nd-color:${cssColor}`
          : ''}"
      >
        <nuxy-circular-progress
          value=${String(c.percent)}
          size=${String(RING_SIZE)}
          stroke-width="7"
          color=${color}
          aria-label=${c.stateLabel}
        >
          <div class="nd-ring__core" data-mark=${mark} ${ref(this.coreRef)}>
            ${this.renderRingCenter(c, mark)}
          </div>
        </nuxy-circular-progress>
        <div class="nd-score">
          <span class="nd-score__label">${t('score.unit')}</span>
          <span class="nd-score__value"
            >${c.headline}${score ? html`<span class="nd-score__max">/100</span>` : nothing}</span
          >
        </div>
        <nuxy-tag variant=${variant}>${c.gradeLabel ?? c.stateLabel}</nuxy-tag>
        ${c.verdictText ? html`<nuxy-text>${c.verdictText}</nuxy-text>` : nothing}
        ${advice ? html`<nuxy-text size="sm" variant="muted">${advice}</nuxy-text>` : nothing}
      </div>
    `
  }

  private renderRow(row: CheckRow, active: boolean): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    return html`
      <nuxy-list-item ?active=${active}>
        <nuxy-list-item-body>
          <nuxy-list-item-text>${row.label}</nuxy-list-item-text>
          <nuxy-list-item-meta>
            ${row.status === 'running'
              ? html`<nuxy-shimmer-text size="xs" text=${t('status.running')}></nuxy-shimmer-text>`
              : row.value}
          </nuxy-list-item-meta>
        </nuxy-list-item-body>
        <nuxy-tag variant=${STATUS_VARIANT[row.status]}>${t(`status.${row.status}`)}</nuxy-tag>
      </nuxy-list-item>
    `
  }

  private panel(title: string, rows: Row[]): TemplateResult | typeof nothing {
    if (rows.length === 0) return nothing
    return html`<nuxy-card-body>
      <nuxy-properties-panel title=${title} rows=${JSON.stringify(rows)}></nuxy-properties-panel>
    </nuxy-card-body>`
  }

  private renderSummaryRow(c: NetworkDoctorController, active: boolean): TemplateResult {
    const t = c.t.t
    const score = c.state.run?.status === 'done' ? c.state.run.score : null
    return html`
      <nuxy-list-item ?active=${active}>
        <nuxy-list-item-body>
          <nuxy-list-item-text>${t('summary.title')}</nuxy-list-item-text>
          <nuxy-list-item-meta>${score ? `${score.overall}/100` : ''}</nuxy-list-item-meta>
        </nuxy-list-item-body>
        <nuxy-tag variant=${this.gradeVariant(c)}>${c.gradeLabel ?? c.stateLabel}</nuxy-tag>
      </nuxy-list-item>
    `
  }

  private renderHistoryRow(c: NetworkDoctorController, active: boolean): TemplateResult {
    return html`
      <nuxy-list-item ?active=${active}>
        <nuxy-list-item-body>
          <nuxy-list-item-text>${c.t.t('history.title')}</nuxy-list-item-text>
          <nuxy-list-item-meta>${c.historyCountLabel}</nuxy-list-item-meta>
        </nuxy-list-item-body>
      </nuxy-list-item>
    `
  }

  private renderList(c: NetworkDoctorController): TemplateResult {
    const index = c.state.selectedIndex
    return html`
      <nuxy-list uniform-items active-index=${index}>
        ${this.renderSummaryRow(c, index === 0)}
        ${c.checkRows.map((row, i) => this.renderRow(row, i + 1 === index))}
        ${c.hasHistoryRow ? this.renderHistoryRow(c, c.historySelected) : nothing}
      </nuxy-list>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-tool-network-doctor': NuxyToolNetworkDoctorElement
  }
}
