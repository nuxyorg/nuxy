import {
  LitElement,
  html,
  nothing,
  customElement,
  property,
  type TemplateResult,
} from '@nuxyorg/core'
import type { NuxyToolElement } from '@nuxyorg/core'
import { KeepassxcController } from './controller.ts'
import type { Entry } from './types.ts'

@customElement('nuxy-tool-keepassxc')
export class NuxyToolKeepassxcElement extends LitElement implements NuxyToolElement {
  protected createRenderRoot(): this {
    return this
  }

  @property({ type: String })
  declare committedQuery: string
  @property({ type: String })
  declare extensionId: string

  private controller: KeepassxcController | null = null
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
    this.controller = new KeepassxcController(() => this.requestUpdate())
    if (this._query) this.controller.store.setState({ query: this._query })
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
      return html`<nuxy-loading-state message=${t('state.loading')}></nuxy-loading-state>`
    }
    const error = c.errorText
    if (c.lockState === 'unlocking') {
      return html`<nuxy-empty-state
        title=${t('state.unlocking')}
        hint=${t('state.unlockingHint')}
      ></nuxy-empty-state>`
    }
    if (c.lockState === 'locked') {
      return html`<nuxy-empty-state
        title=${t('state.locked')}
        hint=${t('state.lockedHint')}
        error=${error ?? ''}
      ></nuxy-empty-state>`
    }
    const alert = error ? html`<nuxy-alert variant="error">${error}</nuxy-alert>` : nothing
    const rows = c.rows
    if (rows.length === 0) {
      return html`${alert}<nuxy-empty-state message=${c.emptyText}></nuxy-empty-state>`
    }
    const selected = c.selected
    return html`
      ${alert}
      <nuxy-two-panel min-scale="1/4" default-position="1/2">
        <div slot="left">
          <nuxy-list active-index=${c.state.selectedIndex}>
            ${rows.map((entry, i) => this.renderRow(entry, i === c.state.selectedIndex))}
          </nuxy-list>
        </div>
        <div slot="right">${selected ? this.renderDetails(c, selected) : nothing}</div>
      </nuxy-two-panel>
    `
  }

  private renderRow(entry: Entry, active: boolean): TemplateResult {
    return html`
      <nuxy-list-item ?active=${active}>
        <nuxy-list-item-body>
          <nuxy-list-item-text ?active=${active}>${entry.title}</nuxy-list-item-text>
          ${entry.group ? html`<nuxy-list-item-meta>${entry.group}</nuxy-list-item-meta>` : nothing}
        </nuxy-list-item-body>
      </nuxy-list-item>
    `
  }

  /** Username / URL / group only: the password is never sent to the frontend. */
  private renderDetails(c: KeepassxcController, entry: Entry): TemplateResult {
    const t = c.t.t
    const d = c.selectedDetails
    const rows = [
      { label: t('detail.group'), value: entry.group || t('detail.root') },
      ...(d?.username ? [{ label: t('detail.username'), value: d.username }] : []),
      ...(d?.url ? [{ label: t('detail.url'), value: d.url }] : []),
    ]
    return html`<nuxy-card-body>
      <nuxy-properties-panel
        title=${entry.title}
        rows=${JSON.stringify(rows)}
      ></nuxy-properties-panel>
    </nuxy-card-body>`
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-tool-keepassxc': NuxyToolKeepassxcElement
  }
}
