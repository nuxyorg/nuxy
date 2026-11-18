import {
  LitElement,
  html,
  nothing,
  customElement,
  property,
  type TemplateResult,
} from '@nuxyorg/core'
import type { NuxyToolElement } from '@nuxyorg/core'
import { AgentUsageController } from './controller.ts'
import type { AgentUsage, UsageWindow } from './types.ts'
import {
  agentMeta,
  agentName,
  resetText,
  statusText,
  todayRows,
  windowLabel,
} from './utils/view.ts'

/** Purely structural layout; spacing comes from theme tokens. */
const COLUMN =
  'display:flex;flex-direction:column;gap:var(--space-3);padding:var(--space-3);min-width:0'

@customElement('nuxy-tool-agent-usage')
export class NuxyToolAgentUsageElement extends LitElement implements NuxyToolElement {
  protected createRenderRoot(): this {
    return this
  }

  @property({ type: String })
  declare query: string
  @property({ type: String })
  declare committedQuery: string
  @property({ type: String })
  declare extensionId: string

  private controller: AgentUsageController | null = null

  connectedCallback(): void {
    super.connectedCallback()
    this.style.display = 'flex'
    this.style.flexDirection = 'column'
    this.style.minHeight = '0'
    this.controller = new AgentUsageController(() => this.requestUpdate())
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
    const { result, failed } = c.state

    if (!result) {
      return failed
        ? html`<nuxy-empty-state error=${t('error.load')}></nuxy-empty-state>`
        : html`<nuxy-loading-state message=${t('loading')}></nuxy-loading-state>`
    }
    if (c.agents.length === 0) {
      return html`<nuxy-empty-state
        title=${t('empty.title')}
        message=${t('empty.message')}
      ></nuxy-empty-state>`
    }

    return html`
      <nuxy-two-panel min-scale="1/5" default-position="1/3">
        <div slot="left">
          <nuxy-list uniform-items active-index=${c.state.selectedIndex}>
            ${c.agents.map((a, i) => this.renderAgentItem(a, i))}
          </nuxy-list>
        </div>
        <div slot="right">${c.selectedAgent ? this.renderDetails(c.selectedAgent) : nothing}</div>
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

  private renderDetails(agent: AgentUsage): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const now = c.state.now
    const status = statusText(agent, now, t)
    const rows = todayRows(agent, t)
    return html`
      <div style=${COLUMN}>
        <nuxy-section-header
          label=${agentName(agent.id)}
          description=${agent.plan ? `${t('plan')}: ${agent.plan}` : ''}
        ></nuxy-section-header>
        ${agent.error
          ? html`<nuxy-callout variant="warning">${t(`error.${agent.error}`)}</nuxy-callout>`
          : nothing}
        ${c.state.failed
          ? html`<nuxy-callout variant="error">${t('error.load')}</nuxy-callout>`
          : nothing}
        ${agent.windows.map((w) => this.renderWindow(w, now))}
        ${status ? html`<nuxy-list-item-meta>${status}</nuxy-list-item-meta>` : nothing}
        <nuxy-properties-panel
          title=${t('today.title')}
          rows=${JSON.stringify(
            rows.length ? rows : [{ label: t('today.title'), value: t('today.none') }]
          )}
        ></nuxy-properties-panel>
      </div>
    `
  }

  private renderWindow(w: UsageWindow, now: number): TemplateResult {
    const t = this.controller!.t.t
    const reset = resetText(w, now, t)
    return html`
      <nuxy-progress-bar
        label=${reset ? `${windowLabel(w, t)} · ${reset}` : windowLabel(w, t)}
        .value=${w.usedPercent}
        max="100"
        show-value
      ></nuxy-progress-bar>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-tool-agent-usage': NuxyToolAgentUsageElement
  }
}
