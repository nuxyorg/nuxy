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
import type { CheckStatus } from './types.ts'
import {
  SCORE_RING_STYLES,
  ScoreRingPop,
  renderScoreRing,
  scoreRingLook,
  type ScoreRingLook,
} from '../shared/score-ring.ts'
import { DetailPanelBinding } from '../shared/detail-panel.ts'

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

  /** Pops the ring core in when a new verdict appears. */
  private ringPop = new ScoreRingPop()
  private coreRef = createRef<HTMLElement>()
  /** Right slot: measured so Enter / → only focus a panel that actually scrolls. */
  private detailBinding = new DetailPanelBinding(() => this.controller?.detailPanel)

  updated(): void {
    this.detailBinding.schedule()
    this.ringPop.update(this.coreRef.value)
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
      ${SCORE_RING_STYLES}
      ${error ? html`<nuxy-alert variant="error">${error}</nuxy-alert>` : nothing}
      <nuxy-two-panel min-scale="1/4" default-position="1/2">
        <div slot="left">${this.renderList(c)}</div>
        <div slot="right" ${ref(this.detailBinding.bind)}>${this.renderSelected(c)}</div>
      </nuxy-two-panel>
    `
  }

  private ringLook(c: NetworkDoctorController): ScoreRingLook {
    const run = c.state.run
    const score = run?.status === 'done' ? run.score : null
    return scoreRingLook(score?.grade ?? null, run?.status === 'running')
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
    const advice = c.adviceText
    return renderScoreRing({
      look: this.ringLook(c),
      percent: c.percent,
      idleIcon: 'globe',
      label: t('score.unit'),
      value: c.headline,
      showMax: !!score,
      ariaLabel: c.stateLabel,
      tagText: c.gradeLabel ?? c.stateLabel,
      coreRef: this.coreRef,
      extra: html`${c.verdictText ? html`<nuxy-text>${c.verdictText}</nuxy-text>` : nothing}
      ${advice ? html`<nuxy-text size="sm" variant="muted">${advice}</nuxy-text>` : nothing}`,
    })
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
        <nuxy-tag variant=${this.ringLook(c).variant}>${c.gradeLabel ?? c.stateLabel}</nuxy-tag>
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
