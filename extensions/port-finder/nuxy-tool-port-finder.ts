import {
  LitElement,
  html,
  nothing,
  customElement,
  property,
  ref,
  type TemplateResult,
} from '@nuxyorg/core'
import type { DeeplinkSource, NuxyToolElement } from '@nuxyorg/core'
import { PortFinderController, type PropRow } from './controller.ts'
import type { Row } from './types.ts'
import { DetailPanelBinding } from '../shared/detail-panel.ts'

const KIND_VARIANT: Record<Row['kind'], string> = {
  process: '',
  service: 'blue',
  container: 'accent',
  'other-user': 'orange',
}

@customElement('nuxy-tool-port-finder')
export class NuxyToolPortFinderElement extends LitElement implements NuxyToolElement {
  /** Right panel: measured so → / ↑↓ only show while it overflows. */
  private detailBinding = new DetailPanelBinding(() => this.controller?.detailPanel)

  protected createRenderRoot(): this {
    return this
  }

  @property({ type: String })
  declare committedQuery: string
  @property({ type: String })
  declare extensionId: string
  /** Origin of the deeplink behind `committedQuery` (set by the tool host). */
  @property({ attribute: false })
  declare deeplinkSource: DeeplinkSource | null

  private controller: PortFinderController | null = null
  private _query = ''
  private _appliedDeeplink: string | null = null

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
    this.controller = new PortFinderController(() => this.requestUpdate())
    this.controller.connect()
    if (this._query) this.controller.setQuery(this._query)
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    this.detailBinding.destroy()
    this.controller?.disconnect()
    this.controller = null
  }

  /** `nuxy://com.nuxy.port-finder/3000` only fills the omnibar with `:3000`. */
  protected updated(): void {
    this.detailBinding.schedule()
    const committed = this.committedQuery ?? ''
    if (!committed || committed === this._query || committed === this._appliedDeeplink) return
    this._appliedDeeplink = committed
    this.controller?.applyDeeplink(committed)
  }

  render(): TemplateResult | typeof nothing {
    const c = this.controller
    if (!c) return nothing
    const t = c.t.t
    this.style.direction = c.t.dir
    if (!c.state.loaded) {
      return html`<nuxy-loading-state message=${t('loading')}></nuxy-loading-state>`
    }
    const alerts = html`
      ${c.state.error ? html`<nuxy-alert variant="error">${c.state.error}</nuxy-alert>` : nothing}
      ${c.missingText.map((m) => html`<nuxy-alert variant="warning">${m}</nuxy-alert>`)}
    `
    const free = c.freeText
    if (free !== null) {
      return html`${alerts}<nuxy-empty-state
          title=${free}
          message=${t('free.hint')}
        ></nuxy-empty-state>`
    }
    const rows = c.rows
    if (rows.length === 0) {
      return html`${alerts}<nuxy-empty-state message=${c.emptyText}></nuxy-empty-state>`
    }
    const selected = c.selected
    return html`
      ${alerts}
      <nuxy-two-panel min-scale="1/4" default-position="1/2">
        <div slot="left">
          <nuxy-list active-index=${c.state.selectedIndex}>
            ${rows.map((row, i) => this.renderRow(c, row, i === c.state.selectedIndex))}
          </nuxy-list>
        </div>
        <div slot="right" ${ref(this.detailBinding.bind)}>
          ${selected ? this.renderDetails(c, selected) : nothing}
        </div>
      </nuxy-two-panel>
    `
  }

  private renderRow(c: PortFinderController, row: Row, active: boolean): TemplateResult {
    const t = c.t.t
    return html`
      <nuxy-list-item ?active=${active}>
        <nuxy-list-item-body>
          <nuxy-list-item-text ?active=${active}>${c.rowTitle(row)}</nuxy-list-item-text>
          <nuxy-list-item-meta>${c.rowMeta(row)}</nuxy-list-item-meta>
        </nuxy-list-item-body>
        <nuxy-tag variant=${row.exposure === 'network' ? 'orange' : ''}
          >${t(`exposure.${row.exposure}`)}</nuxy-tag
        >
        <nuxy-tag variant=${KIND_VARIANT[row.kind]}>${t(`kind.${row.kind}`)}</nuxy-tag>
      </nuxy-list-item>
    `
  }

  private panel(title: string, rows: PropRow[]): TemplateResult | typeof nothing {
    if (rows.length === 0) return nothing
    return html`<nuxy-card-body>
      <nuxy-properties-panel title=${title} rows=${JSON.stringify(rows)}></nuxy-properties-panel>
    </nuxy-card-body>`
  }

  private renderDetails(c: PortFinderController, row: Row): TemplateResult {
    const t = c.t.t
    const chain = c.chainText(row)
    return html`
      ${this.panel(t('panel.process'), c.processRows(row))}
      ${chain ? this.panel(t('panel.chain'), [{ label: '', value: chain }]) : nothing}
      ${this.panel(t('panel.unit'), c.unitRows(row))}
      ${this.panel(t('panel.socket'), c.socketRows(row))}
      ${this.panel(t('panel.stop'), c.stopRows(row))}
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-tool-port-finder': NuxyToolPortFinderElement
  }
}
