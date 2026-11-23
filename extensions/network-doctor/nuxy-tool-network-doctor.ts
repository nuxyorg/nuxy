import {
  LitElement,
  html,
  nothing,
  customElement,
  property,
  type TemplateResult,
} from '@nuxyorg/core'
import type { NuxyToolElement } from '@nuxyorg/core'
import { NetworkDoctorController, type CheckRow, type Row } from './controller.ts'
import type { CheckStatus, HealthScore } from './types.ts'

const RING_SIZE = 148

const GRADE_VARIANT: Record<HealthScore['grade'], string> = {
  great: 'green',
  good: 'accent',
  average: 'orange',
  poor: 'red',
  offline: 'red',
}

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
      <nuxy-two-panel min-scale="1/4" default-position="2/5">
        <div slot="left">${this.renderVerdict(c)}</div>
        <div slot="right">${this.renderChecks(c)}</div>
      </nuxy-two-panel>
    `
  }

  private renderVerdict(c: NetworkDoctorController): TemplateResult {
    const t = c.t.t
    const run = c.state.run
    const score = run?.status === 'done' ? run.score : null
    const variant = score ? GRADE_VARIANT[score.grade] : run?.status === 'running' ? 'blue' : ''
    const advice = c.adviceText
    return html`
      <div
        style="box-sizing:border-box;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:var(--space-3);height:100%;padding:var(--space-4);text-align:center"
      >
        <nuxy-circular-progress
          value=${String(c.percent)}
          size=${String(RING_SIZE)}
          stroke-width="6"
          aria-label=${c.stateLabel}
        ></nuxy-circular-progress>
        <nuxy-heading level="1">${c.headline}</nuxy-heading>
        <nuxy-text size="sm" variant="muted">${t('score.unit')}</nuxy-text>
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

  private renderChecks(c: NetworkDoctorController): TemplateResult {
    const t = c.t.t
    const index = c.state.selectedIndex
    const selected = c.selectedRow
    return html`
      <nuxy-list uniform-items active-index=${index}>
        ${c.checkRows.map((row, i) => this.renderRow(row, i === index))}
      </nuxy-list>
      ${selected ? this.panel(selected.label, c.detailRows) : nothing}
      ${this.panel(t('history.title'), c.historyRows)}
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-tool-network-doctor': NuxyToolNetworkDoctorElement
  }
}
