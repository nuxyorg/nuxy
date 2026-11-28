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
import { DetailPanelBinding } from '../shared/detail-panel.ts'
import {
  PcHealthController,
  type CheckRow,
  type RelatedRow,
  type Row,
  type DriveCard,
  type DriveTone,
  type TemperatureBar,
  type TempTone,
} from './controller.ts'
import type { CheckStatus, HealthScore } from './types.ts'
import type { DiagGrade } from '../shared/diag-summary.ts'
import {
  SCORE_RING_STYLES,
  ScoreRingPop,
  renderScoreRing,
  scoreRingLook,
  type ScoreRingLook,
} from '../shared/score-ring.ts'

const GRADE_VARIANT: Record<HealthScore['grade'], string> = {
  great: 'green',
  good: 'accent',
  average: 'orange',
  poor: 'red',
}

/** Hub rows: the other tools' grades, plus Network Doctor's offline. */
const HUB_VARIANT: Record<DiagGrade, string> = { ...GRADE_VARIANT, offline: 'red' }

/** Bar colour per tone: the same green → amber → red the check uses. */
const TONE_COLOR: Record<TempTone, string> = {
  ok: '--syntax-green',
  warn: '--syntax-constant',
  hot: '--syntax-invalid',
}

const BAR_STYLES = html`<style>
  /* Same box and title as <nuxy-properties-panel>, so both sections line up. */
  nuxy-tool-pc-health .ph-temps {
    background: var(--surface-overlay);
    border-radius: var(--radius-lg);
    padding: var(--space-3) var(--space-4);
    font-size: var(--font-sm);
  }
  nuxy-tool-pc-health .ph-temps__title {
    font-weight: 600;
    margin-bottom: var(--space-3);
    padding-bottom: var(--space-2);
    border-bottom: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.1));
    opacity: 0.9;
  }
  nuxy-tool-pc-health .ph-drive__title {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }
  /* Same label / value grid as <nuxy-properties-panel>. */
  nuxy-tool-pc-health .ph-drive__grid {
    display: grid;
    grid-template-columns: 140px minmax(0, 1fr);
    gap: var(--space-2) var(--space-4);
  }
  nuxy-tool-pc-health .ph-drive__label {
    opacity: 0.5;
    font-size: var(--font-xs);
    padding-top: var(--space-1);
  }
  nuxy-tool-pc-health .ph-drive__value {
    color: var(--text-primary);
    min-width: 0;
    overflow-wrap: anywhere;
  }
  nuxy-tool-pc-health .ph-drives {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  nuxy-tool-pc-health .ph-temps__list {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  nuxy-tool-pc-health .ph-temp__head {
    display: flex;
    justify-content: space-between;
    gap: var(--space-2);
    margin-block-end: var(--space-1);
  }
  nuxy-tool-pc-health .ph-temp__value {
    font-variant-numeric: tabular-nums;
    font-weight: 600;
  }
</style>`

/** Good / Caution / Bad as tags, like CrystalDiskInfo's coloured health box. */
const DRIVE_VARIANT: Record<DriveTone, string> = { ok: 'green', warn: 'orange', bad: 'red' }

const STATUS_VARIANT: Record<CheckStatus, string> = {
  running: 'blue',
  pass: 'green',
  warn: 'orange',
  fail: 'red',
  skipped: '',
}

@customElement('nuxy-tool-pc-health')
export class NuxyToolPcHealthElement extends LitElement implements NuxyToolElement {
  protected createRenderRoot(): this {
    return this
  }

  @property({ type: String })
  declare committedQuery: string
  @property({ type: String })
  declare extensionId: string

  private controller: PcHealthController | null = null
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
    this.controller = new PcHealthController(() => this.requestUpdate())
    this.controller.connect()
  }

  /** Right slot: measured so the scroll keys only show when it overflows. */
  private detailBinding = new DetailPanelBinding(() => this.controller?.detailPanel)

  /** Pops the ring core in when a new verdict appears. */
  private ringPop = new ScoreRingPop()
  private coreRef = createRef<HTMLElement>()

  updated(): void {
    this.detailBinding.schedule()
    this.ringPop.update(this.coreRef.value)
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    this.detailBinding.destroy()
    this.controller?.disconnect()
    this.controller = null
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
      ${error ? html`<nuxy-alert variant="error">${error}</nuxy-alert>` : nothing}
      <nuxy-two-panel min-scale="1/4" default-position="1/2">
        <div slot="left">${this.renderList(c)}</div>
        <div slot="right" ${ref(this.detailBinding.bind)}>${this.renderSelected(c)}</div>
      </nuxy-two-panel>
    `
  }

  private ringLook(c: PcHealthController): ScoreRingLook {
    const run = c.state.run
    const score = run?.status === 'done' ? run.score : null
    return scoreRingLook(score?.grade ?? null, run?.status === 'running')
  }

  private renderVerdict(c: PcHealthController): TemplateResult {
    const t = c.t.t
    const run = c.state.run
    const score = run?.status === 'done' ? run.score : null
    const advice = c.adviceText
    return html`${SCORE_RING_STYLES}
    ${renderScoreRing({
      look: this.ringLook(c),
      percent: c.percent,
      idleIcon: 'gauge',
      label: t('score.unit'),
      value: c.headline,
      showMax: !!score,
      ariaLabel: c.stateLabel,
      tagText: c.gradeLabel ?? c.stateLabel,
      coreRef: this.coreRef,
      extra: html`${c.verdictText ? html`<nuxy-text>${c.verdictText}</nuxy-text>` : nothing}
      ${advice ? html`<nuxy-text size="sm" variant="muted">${advice}</nuxy-text>` : nothing}`,
    })}`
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

  /** Right panel: whatever the selected list row is about. */
  private renderSelected(c: PcHealthController): TemplateResult | typeof nothing {
    const t = c.t.t
    if (c.summarySelected) return this.renderVerdict(c)
    if (c.historySelected) return this.panel(t('history.title'), c.historyRows)
    const related = c.selectedRelated
    if (related) return this.panel(related.title, c.relatedDetailRows)
    const row = c.selectedRow
    if (!row) return nothing
    return html`${this.panel(row.label, c.detailRows)}
    ${this.renderTemperatureBars(c.temperatureBars, t(`readings.${row.id}`))}
    ${this.renderDrives(c.driveCards)} ${this.panel(t(`readings.${row.id}`), c.readingRows)}`
  }

  /** One box per disk: model and health tag, then its SMART values. */
  private renderDrives(cards: DriveCard[]): TemplateResult | typeof nothing {
    if (cards.length === 0) return nothing
    const t = this.controller!.t.t
    return html`${BAR_STYLES}
      <nuxy-card-body>
        <div class="ph-drives">
          ${cards.map(
            (card) =>
              html`<div class="ph-temps">
                <div class="ph-temps__title ph-drive__title">
                  <span>${card.title}</span>
                  ${card.tone
                    ? html`<nuxy-tag variant=${DRIVE_VARIANT[card.tone]}>
                        ${t(
                          `drive.status.${card.tone === 'ok' ? 'pass' : card.tone === 'warn' ? 'warn' : 'fail'}`
                        )}
                      </nuxy-tag>`
                    : nothing}
                </div>
                <div class="ph-drive__grid">
                  ${card.rows.map(
                    (r) =>
                      html`<div class="ph-drive__label">${r.label}</div>
                        <div class="ph-drive__value">${r.value}</div>`
                  )}
                </div>
              </div>`
          )}
        </div>
      </nuxy-card-body>`
  }

  /** Each sensor from 20 °C up to its reported limit; the limits sit under the bar. */
  private renderTemperatureBars(
    bars: TemperatureBar[],
    title: string
  ): TemplateResult | typeof nothing {
    if (bars.length === 0) return nothing
    return html`${BAR_STYLES}
      <nuxy-card-body>
        <div class="ph-temps">
          <div class="ph-temps__title">${title}</div>
          <div class="ph-temps__list">
            ${bars.map(
              (b) =>
                html`<div class="ph-temp">
                  <div class="ph-temp__head">
                    <nuxy-text size="sm">${b.label}</nuxy-text>
                    <nuxy-text size="sm" class="ph-temp__value">${b.value}</nuxy-text>
                  </div>
                  <nuxy-progress-bar
                    instant
                    size="sm"
                    aria-label=${`${b.label}: ${b.value}`}
                    segments=${JSON.stringify([
                      { value: b.fill, max: b.range, color: TONE_COLOR[b.tone] },
                    ])}
                  ></nuxy-progress-bar>
                  <nuxy-text size="xs" variant="muted">${b.limits}</nuxy-text>
                </div>`
            )}
          </div>
        </div>
      </nuxy-card-body>`
  }

  private renderSummaryRow(c: PcHealthController, active: boolean): TemplateResult {
    const t = c.t.t
    const run = c.state.run
    const score = run?.status === 'done' ? run.score : null
    const variant = this.ringLook(c).variant
    return html`
      <nuxy-list-item ?active=${active}>
        <nuxy-list-item-body>
          <nuxy-list-item-text>${t('summary.title')}</nuxy-list-item-text>
          <nuxy-list-item-meta>${score ? `${score.overall}/100` : ''}</nuxy-list-item-meta>
        </nuxy-list-item-body>
        <nuxy-tag variant=${variant}>${c.gradeLabel ?? c.stateLabel}</nuxy-tag>
      </nuxy-list-item>
    `
  }

  /** Another diagnostic tool: its latest result; Enter opens it. */
  private renderRelatedRow(row: RelatedRow, active: boolean): TemplateResult {
    const variant = row.running ? 'blue' : row.grade ? HUB_VARIANT[row.grade] : ''
    return html`
      <nuxy-list-item ?active=${active}>
        <nuxy-list-item-body>
          <nuxy-list-item-text>${row.label}</nuxy-list-item-text>
          <nuxy-list-item-meta>${row.value}</nuxy-list-item-meta>
        </nuxy-list-item-body>
        <nuxy-tag variant=${variant}>${row.tag}</nuxy-tag>
      </nuxy-list-item>
    `
  }

  private renderHistoryRow(c: PcHealthController, active: boolean): TemplateResult {
    return html`
      <nuxy-list-item ?active=${active}>
        <nuxy-list-item-body>
          <nuxy-list-item-text>${c.t.t('history.title')}</nuxy-list-item-text>
          <nuxy-list-item-meta>${c.historyCountLabel}</nuxy-list-item-meta>
        </nuxy-list-item-body>
      </nuxy-list-item>
    `
  }

  private renderList(c: PcHealthController): TemplateResult {
    const index = c.state.selectedIndex
    return html`
      <nuxy-list uniform-items active-index=${index}>
        ${this.renderSummaryRow(c, index === 0)}
        ${c.checkRows.map((row, i) => this.renderRow(row, i + 1 === index))}
        ${c.relatedRows.map((row, i) =>
          this.renderRelatedRow(row, c.checkRows.length + 1 + i === index)
        )}
        ${c.hasHistoryRow ? this.renderHistoryRow(c, c.historySelected) : nothing}
      </nuxy-list>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-tool-pc-health': NuxyToolPcHealthElement
  }
}
