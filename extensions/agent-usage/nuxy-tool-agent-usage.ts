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
import { DetailPanelBinding } from '../shared/detail-panel.ts'
import { prefersReducedMotion, SLIDE_MS, slidePages } from '../shared/slide.ts'
import { AgentUsageController } from './controller.ts'
import type { AgentUsage, UsageWindow } from './types.ts'
import {
  agentHistorySeries,
  agentMeta,
  agentName,
  historyRows,
  historySummary,
  limitBarSlots,
  modelRows,
  planName,
  statusText,
  todayRows,
  windowTitle,
} from './utils/view.ts'
import { ADVICE_VARIANT, adviceText, nowAdvice } from './utils/peak.ts'

/** Purely structural layout; spacing comes from theme tokens. */
const COLUMN =
  'display:flex;flex-direction:column;gap:var(--space-3);padding-block:var(--space-2);min-width:0'
/** Same inset as nuxy-properties-panel, so the bars line up with the rows below. */
const INSET =
  'display:flex;flex-direction:column;gap:var(--space-4);padding-inline:var(--space-4);min-width:0'
/** Plan bars + status: fixed slots so agents with 1–3 windows don’t shift the panel. */
const LIMITS = 'display:flex;flex-direction:column;gap:var(--space-4);min-width:0'
/** Stacks current + leaving detail pages for the vertical slide. */
const VIEWPORT = 'display:grid;min-height:0;height:100%;overflow:hidden;align-content:start'
const PAGE = 'grid-area:1/1;min-width:0;min-height:0;overflow:auto;will-change:transform,opacity'

@customElement('nuxy-tool-agent-usage')
export class NuxyToolAgentUsageElement extends LitElement implements NuxyToolElement {
  protected createRenderRoot(): this {
    return this
  }

  @property({ type: String })
  declare committedQuery: string
  @property({ type: String })
  declare extensionId: string

  private controller: AgentUsageController | null = null
  private _query = ''
  /** Agent whose page is sliding out; kept until the animation ends. */
  private leaving: AgentUsage | null = null
  /** Consumed in `updated` so a mid-slide reload does not restart the WAAPI. */
  private pendingSlide: 1 | -1 | null = null
  private leaveTimer: ReturnType<typeof setTimeout> | null = null
  private lastIndex = 0
  private currentPageEl: HTMLElement | null = null
  private leavingPageEl: HTMLElement | null = null
  /** The current page scrolls: measured so → / ↑↓ only show while it overflows. */
  private detailBinding = new DetailPanelBinding(() => this.controller?.detailPanel)
  /** Stable ref callback: a new arrow per render would unbind the panel (and drop its focus). */
  private bindCurrentPage = (el: Element | undefined): void => {
    this.currentPageEl = (el as HTMLElement | undefined) ?? null
    this.detailBinding.bind(el)
  }

  /** Omnibar text: filters the agent list. */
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
    this.style.minHeight = '0'
    this.controller = new AgentUsageController(() => this.onControllerUpdate())
    this.controller.connect()
    if (this._query) this.controller.setQuery(this._query)
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    if (this.leaveTimer !== null) clearTimeout(this.leaveTimer)
    this.leaveTimer = null
    this.leaving = null
    this.pendingSlide = null
    this.detailBinding.destroy()
    this.controller?.disconnect()
    this.controller = null
  }

  private onControllerUpdate(): void {
    const c = this.controller
    if (!c) return
    const next = c.state.selectedIndex
    const dir = c.state.slideDir
    if (dir !== null && next !== this.lastIndex && !prefersReducedMotion() && this.agentsReady()) {
      const prev = c.agents[this.lastIndex]
      if (prev) {
        this.leaving = prev
        this.pendingSlide = dir
      }
    }
    this.lastIndex = next
    this.requestUpdate()
  }

  private agentsReady(): boolean {
    return (this.controller?.agents.length ?? 0) > 0
  }

  protected updated(): void {
    this.detailBinding.schedule()
    const c = this.controller
    const dir = this.pendingSlide
    if (!c || !this.leaving || dir === null) return
    this.pendingSlide = null
    slidePages(this.currentPageEl, this.leavingPageEl, dir)
    if (this.leaveTimer !== null) clearTimeout(this.leaveTimer)
    this.leaveTimer = setTimeout(() => {
      this.leaveTimer = null
      this.leaving = null
      c.clearSlideDir()
      this.requestUpdate()
    }, SLIDE_MS)
  }

  render(): TemplateResult | typeof nothing {
    const c = this.controller
    if (!c) return nothing
    const t = c.t.t
    const { result, failed } = c.state

    if (!result) {
      return failed
        ? html`<nuxy-empty-state error=${t('error.load')}></nuxy-empty-state>`
        : html`<nuxy-loading-state message=${t('loading')}></nuxy-loading-state>`
    }
    if (c.filteredOut) {
      return html`<nuxy-empty-state
        message=${t('empty.noResults', { query: c.state.query.trim() })}
      ></nuxy-empty-state>`
    }
    if (c.agents.length === 0) {
      return html`<nuxy-empty-state
        title=${t('empty.title')}
        message=${t('empty.message')}
      ></nuxy-empty-state>`
    }

    const current = c.selectedAgent
    return html`
      <nuxy-two-panel min-scale="1/5" default-position="1/3">
        <div slot="left">
          <nuxy-list uniform-items active-index=${c.state.selectedIndex}>
            ${c.agents.map((a, i) => this.renderAgentItem(a, i))}
          </nuxy-list>
        </div>
        <div slot="right" style=${VIEWPORT}>
          ${current
            ? html`<div class="au-page au-page--current" style=${PAGE} ${ref(this.bindCurrentPage)}>
                ${this.renderDetails(current)}
              </div>`
            : nothing}
          ${this.leaving
            ? html`<div
                class="au-page au-page--leaving"
                style=${PAGE}
                aria-hidden="true"
                ${ref((el) => {
                  this.leavingPageEl = el as HTMLElement | null
                })}
              >
                ${this.renderDetails(this.leaving)}
              </div>`
            : nothing}
        </div>
      </nuxy-two-panel>
    `
  }

  private renderAgentItem(agent: AgentUsage, idx: number): TemplateResult {
    const c = this.controller!
    return html`
      <nuxy-list-item
        ?active=${idx === c.state.selectedIndex}
        @click=${() => c.setSelectedIndex(idx)}
      >
        <nuxy-list-item-body>
          <nuxy-list-item-text>${agentName(agent.id)}</nuxy-list-item-text>
          <nuxy-list-item-meta>${agentMeta(agent, c.t.t)}</nuxy-list-item-meta>
        </nuxy-list-item-body>
      </nuxy-list-item>
    `
  }

  private renderLimitBar(w: UsageWindow | null, now: number): TemplateResult {
    if (!w) {
      // Invisible twin of a labeled bar — reserves the same vertical space.
      return html`<nuxy-progress-bar
        instant
        label=" "
        .value=${0}
        max="100"
        style="visibility:hidden"
        aria-hidden="true"
      ></nuxy-progress-bar>`
    }
    return html`<nuxy-progress-bar
      instant
      label=${windowTitle(w, now, this.controller!.t.t)}
      .value=${w.usedPercent}
      max="100"
    ></nuxy-progress-bar>`
  }

  private renderDetails(agent: AgentUsage): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const now = c.state.now
    const status = statusText(agent, now, t)
    const today = todayRows(agent, t)
    const days = historyRows(agent, t)
    const models = modelRows(agent, t)
    const series = agentHistorySeries(agent)
    const hasHistory = series.some((v) => v > 0)
    const advice = nowAdvice(agent, now)
    return html`
      <div style=${COLUMN}>
        <nuxy-section-header
          label=${agentName(agent.id)}
          description=${agent.plan ? `${t('plan')}: ${planName(agent.plan)}` : ''}
        ></nuxy-section-header>
        <div style=${INSET}>
          ${agent.error
            ? html`<nuxy-callout variant="warning">${t(`error.${agent.error}`)}</nuxy-callout>`
            : nothing}
          ${c.state.failed
            ? html`<nuxy-callout variant="error">${t('error.load')}</nuxy-callout>`
            : nothing}
          ${advice
            ? html`<nuxy-callout
                variant=${ADVICE_VARIANT[advice.verdict]}
                title=${t(`advice.verdict.${advice.verdict}`)}
                >${adviceText(advice, now, t)}</nuxy-callout
              >`
            : nothing}
          <div style=${LIMITS}>
            ${limitBarSlots(agent.windows).map((w) => this.renderLimitBar(w, now))}
            <nuxy-list-item-meta>${status || '\u00a0'}</nuxy-list-item-meta>
          </div>
        </div>
        <nuxy-section-header
          label=${t('history.title')}
          description=${historySummary(agent, t)}
        ></nuxy-section-header>
        <div style=${INSET}>
          ${hasHistory
            ? html`<nuxy-sparkline
                .values=${series}
                .points=${series.length}
                min="0"
                fill
                label=${t('history.title')}
                style="height:48px"
              ></nuxy-sparkline>`
            : nothing}
        </div>
        ${days.length
          ? html`<nuxy-properties-panel
              title=${t('history.days')}
              rows=${JSON.stringify(days)}
            ></nuxy-properties-panel>`
          : nothing}
        ${models.length
          ? html`<nuxy-properties-panel
              title=${t('models.title')}
              rows=${JSON.stringify(models)}
            ></nuxy-properties-panel>`
          : nothing}
        <nuxy-properties-panel
          title=${t('today.title')}
          rows=${JSON.stringify(
            today.length ? today : [{ label: t('today.title'), value: t('today.none') }]
          )}
        ></nuxy-properties-panel>
      </div>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-tool-agent-usage': NuxyToolAgentUsageElement
  }
}
