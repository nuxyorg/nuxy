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
import type { AgentUsage } from './types.ts'
import { agentMeta, agentName, planName, statusText, todayRows, windowTitle } from './utils/view.ts'

/** Purely structural layout; spacing comes from theme tokens. */
const COLUMN =
  'display:flex;flex-direction:column;gap:var(--space-3);padding-block:var(--space-2);min-width:0'
/** Same inset as nuxy-properties-panel, so the bars line up with the rows below. */
const INSET =
  'display:flex;flex-direction:column;gap:var(--space-4);padding-inline:var(--space-4);min-width:0'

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
          description=${agent.plan ? `${t('plan')}: ${planName(agent.plan)}` : ''}
        ></nuxy-section-header>
        <div style=${INSET}>
          ${agent.error
            ? html`<nuxy-callout variant="warning">${t(`error.${agent.error}`)}</nuxy-callout>`
            : nothing}
          ${c.state.failed
            ? html`<nuxy-callout variant="error">${t('error.load')}</nuxy-callout>`
            : nothing}
          ${agent.windows.map(
            (w) => html`
              <nuxy-progress-bar
                label=${windowTitle(w, now, t)}
                .value=${w.usedPercent}
                max="100"
              ></nuxy-progress-bar>
            `
          )}
          ${status ? html`<nuxy-list-item-meta>${status}</nuxy-list-item-meta>` : nothing}
        </div>
        <nuxy-properties-panel
          title=${t('today.title')}
          rows=${JSON.stringify(
            rows.length ? rows : [{ label: t('today.title'), value: t('today.none') }]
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
