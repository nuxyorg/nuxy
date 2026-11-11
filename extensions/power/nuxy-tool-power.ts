import {
  LitElement,
  html,
  nothing,
  customElement,
  property,
  type TemplateResult,
} from '@nuxyorg/core'
import type { NuxyToolElement } from '@nuxyorg/core'
import { PowerController } from './controller.ts'
import { POWER_ICONS } from './utils/icons.ts'
import { requiresConfirm, type PowerAction } from './utils/commands.ts'

@customElement('nuxy-tool-power')
export class NuxyToolPowerElement extends LitElement implements NuxyToolElement {
  protected createRenderRoot(): this {
    return this
  }

  @property({ type: String })
  declare committedQuery: string
  @property({ type: String })
  declare extensionId: string

  private controller: PowerController | null = null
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
    this.style.minHeight = '0'
    this.controller = new PowerController(() => this.requestUpdate())
    this.controller.connect()
    if (this._query) this.controller.setQuery(this._query)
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
    const actions = c.visibleActions

    if (actions.length === 0) {
      return html`<nuxy-empty-state message=${t('empty.noMatching')}></nuxy-empty-state>`
    }

    return html`
      <nuxy-list uniform-items active-index=${c.state.selectedIndex}>
        ${actions.map((action, idx) => this.renderItem(action, idx === c.state.selectedIndex, idx))}
      </nuxy-list>
    `
  }

  private renderItem(action: PowerAction, active: boolean, idx: number): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const running = c.state.running === action
    return html`
      <nuxy-list-item ?active=${active} @click=${() => c.setSelectedIndex(idx)}>
        <nuxy-item-leading size="md"
          ><nuxy-icon name=${POWER_ICONS[action]}></nuxy-icon
        ></nuxy-item-leading>
        <nuxy-list-item-body>
          <nuxy-list-item-text>${c.label(action)}</nuxy-list-item-text>
          <nuxy-list-item-meta>
            ${running
              ? html`<nuxy-shimmer-text size="xs" text=${c.label(action)}></nuxy-shimmer-text>`
              : requiresConfirm(action)
                ? `${t(`descriptions.${action}`)} · ${t('actions.holdToConfirm')}`
                : t(`descriptions.${action}`)}
          </nuxy-list-item-meta>
        </nuxy-list-item-body>
      </nuxy-list-item>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-tool-power': NuxyToolPowerElement
  }
}
