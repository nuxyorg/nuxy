import {
  LitElement,
  html,
  nothing,
  customElement,
  property,
  ref,
  type TemplateResult,
} from '@nuxyorg/core'
import type { NuxyToolElement } from '@nuxyorg/core'
import { PomodoroController } from './controller.ts'
import type { PomodoroState } from './types.ts'
import { DetailPanelBinding } from '../shared/detail-panel.ts'

const RING_SIZE = 168

@customElement('nuxy-tool-pomodoro')
export class NuxyToolPomodoroElement extends LitElement implements NuxyToolElement {
  /** Right panel: measured so → / ↑↓ only show while it overflows. */
  private detailBinding = new DetailPanelBinding(() => this.controller?.detailPanel)

  protected createRenderRoot(): this {
    return this
  }

  @property({ type: String })
  declare committedQuery: string
  @property({ type: String })
  declare extensionId: string

  private controller: PomodoroController | null = null
  private _query = ''

  get query(): string {
    return this._query
  }

  set query(value: string) {
    const next = value ?? ''
    if (this._query === next) return
    this._query = next
    this.controller?.setQuery(next)
  }

  connectedCallback(): void {
    super.connectedCallback()
    this.style.display = 'flex'
    this.style.flexDirection = 'column'
    this.style.flex = '1'
    this.style.minHeight = '0'
    this.controller = new PomodoroController(() => this.requestUpdate())
    this.controller.connect()
    if (this._query) this.controller.setQuery(this._query)
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    this.detailBinding.destroy()
    this.controller?.disconnect()
    this.controller = null
  }

  protected updated(): void {
    this.detailBinding.schedule()
  }

  render(): TemplateResult | typeof nothing {
    const c = this.controller
    if (!c) return nothing
    const t = c.t.t
    this.style.direction = c.t.dir
    const { timer, error } = c.state
    const alert = error ? html`<nuxy-alert variant="error">${error}</nuxy-alert>` : nothing
    if (!timer) {
      return html`${alert}<nuxy-loading-state message=${t('loading')}></nuxy-loading-state>`
    }
    return html`
      ${alert}
      <nuxy-two-panel min-scale="1/4" default-position="1/2">
        <div slot="left">${this.renderTimer(timer)}</div>
        <div slot="right" ${ref(this.detailBinding.bind)}>${this.renderDetails(timer)}</div>
      </nuxy-two-panel>
    `
  }

  private renderTimer(s: PomodoroState): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const status =
      s.status === 'paused'
        ? html`<nuxy-tag variant="orange">${t('status.paused')}</nuxy-tag>`
        : s.status === 'idle'
          ? html`<nuxy-tag>${t('status.ready')}</nuxy-tag>`
          : html`<nuxy-tag variant=${s.phase === 'work' ? 'red' : 'green'}
              >${t('status.running')}</nuxy-tag
            >`
    return html`
      <div
        style="box-sizing:border-box;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:var(--space-3);height:100%;padding:var(--space-4)"
      >
        <nuxy-text size="sm" variant="muted">${t(`phase.${s.phase}`)}</nuxy-text>
        <nuxy-circular-progress
          value=${String(c.percent)}
          size=${String(RING_SIZE)}
          stroke-width="6"
          aria-label=${t('phase.' + s.phase)}
        ></nuxy-circular-progress>
        <nuxy-heading level="1">${c.clock}</nuxy-heading>
        ${status}
      </div>
    `
  }

  private renderDetails(s: PomodoroState): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const every = c.state.durations?.longBreakEvery ?? 4
    const preview = s.status === 'idle' ? c.taskPreview : ''
    const task = preview || s.task
    const rows: Array<{ label: string; value: string }> = [
      { label: t('detail.task'), value: task || t('detail.noTask') },
      { label: t('detail.round'), value: t('detail.roundValue', { round: c.round, total: every }) },
      {
        label: t('detail.today'),
        value: t(
          'detail.todayValue',
          { count: s.today.completed, time: c.focusToday },
          s.today.completed
        ),
      },
    ]
    const d = c.state.durations
    if (d) {
      rows.push({
        label: t('detail.lengths'),
        value: t('detail.lengthsValue', { work: d.work, short: d.shortBreak, long: d.longBreak }),
      })
    }
    const history = c.historyRows
    return html`
      <nuxy-card-body>
        <nuxy-properties-panel
          title=${t('detail.title')}
          rows=${JSON.stringify(rows)}
        ></nuxy-properties-panel>
      </nuxy-card-body>
      ${s.status === 'idle' && !preview
        ? html`<nuxy-card-body>
            <nuxy-text size="sm" variant="muted">${t('detail.hint')}</nuxy-text>
          </nuxy-card-body>`
        : nothing}
      ${history.length
        ? html`<nuxy-card-body>
            <nuxy-properties-panel
              title=${t('history.title')}
              rows=${JSON.stringify(history)}
            ></nuxy-properties-panel>
          </nuxy-card-body>`
        : nothing}
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-tool-pomodoro': NuxyToolPomodoroElement
  }
}
