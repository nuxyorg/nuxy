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
import { SpeedTestController, type Row } from './controller.ts'
import {
  SCORE_RING_STYLES,
  ScoreRingPop,
  renderScoreRing,
  scoreRingLook,
  type ScoreRingLook,
} from '../shared/score-ring.ts'

@customElement('nuxy-tool-speed-test')
export class NuxyToolSpeedTestElement extends LitElement implements NuxyToolElement {
  protected createRenderRoot(): this {
    return this
  }

  @property({ type: String })
  declare committedQuery: string
  @property({ type: String })
  declare extensionId: string

  private controller: SpeedTestController | null = null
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
    this.controller = new SpeedTestController(() => this.requestUpdate())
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
        <div slot="left" style="display:flex;flex-direction:column">${this.renderGauge(c)}</div>
        <div slot="right" ${ref(this.detailBinding.bind)}>${this.renderDetails(c)}</div>
      </nuxy-two-panel>
    `
  }

  private ringLook(c: SpeedTestController): ScoreRingLook {
    const run = c.state.run
    const look = scoreRingLook(c.score?.grade ?? null, run?.status === 'running')
    // A failed or cancelled run has no grade but still needs a tag color.
    if (look.mark === 'idle' && run) look.variant = run.status === 'error' ? 'red' : 'orange'
    return look
  }

  private renderGauge(c: SpeedTestController): TemplateResult {
    const t = c.t.t
    const score = c.score
    return html`${SCORE_RING_STYLES}
    ${renderScoreRing({
      look: this.ringLook(c),
      percent: c.percent,
      idleIcon: 'gauge',
      label: c.headlineUnit,
      value: c.headline,
      showMax: !!score,
      ariaLabel: c.phaseLabel,
      tagText: score ? t(`score.grade.${score.grade}`) : c.phaseLabel,
      coreRef: this.coreRef,
    })}`
  }

  private panel(title: string, rows: Row[]): TemplateResult | typeof nothing {
    if (rows.length === 0) return nothing
    return html`<nuxy-card-body>
      <nuxy-properties-panel title=${title} rows=${JSON.stringify(rows)}></nuxy-properties-panel>
    </nuxy-card-body>`
  }

  private renderDetails(c: SpeedTestController): TemplateResult {
    const t = c.t.t
    return html`
      ${this.panel(t('panel.score'), c.scoreRows)} ${this.panel(t('panel.speed'), c.speedRows)}
      ${this.panel(t('panel.latency'), c.latencyRows)}
      ${this.panel(t('panel.connection'), c.connectionRows)}
      ${!c.state.run
        ? html`<nuxy-card-body>
            <nuxy-text size="sm" variant="muted">${t('hint')}</nuxy-text>
          </nuxy-card-body>`
        : nothing}
      ${this.panel(t('history.title'), c.historyRows)}
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-tool-speed-test': NuxyToolSpeedTestElement
  }
}
