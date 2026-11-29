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
import { DevToolkitController, type Row } from './controller.ts'
import { DetailPanelBinding } from '../shared/detail-panel.ts'

const TONE_VARIANT = { warning: 'orange', error: 'red' } as const

@customElement('nuxy-tool-dev-toolkit')
export class NuxyToolDevToolkitElement extends LitElement implements NuxyToolElement {
  /** Right panel: measured so → / ↑↓ only show while it overflows. */
  private detailBinding = new DetailPanelBinding(() => this.controller?.detailPanel)

  protected createRenderRoot(): this {
    return this
  }

  @property({ type: String })
  declare committedQuery: string
  @property({ type: String })
  declare extensionId: string

  private controller: DevToolkitController | null = null
  private _query = ''

  get query(): string {
    return this._query
  }

  set query(value: string) {
    this._query = value ?? ''
    this.controller?.setQuery(this._query)
  }

  connectedCallback(): void {
    super.connectedCallback()
    this.style.display = 'flex'
    this.style.flexDirection = 'column'
    this.style.flex = '1'
    this.style.minHeight = '0'
    this.controller = new DevToolkitController(() => this.requestUpdate())
    this.controller.connect()
    this.controller.setQuery(this._query)
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    this.detailBinding.destroy()
    this.controller?.disconnect()
    this.controller = null
  }

  private renderRow(row: Row, active: boolean): TemplateResult {
    return html`
      ${row.first && row.kindLabel
        ? html`<nuxy-section-header label=${row.kindLabel}></nuxy-section-header>`
        : nothing}
      <nuxy-list-item ?active=${active}>
        <nuxy-list-item-body>
          <nuxy-list-item-text>${row.label}</nuxy-list-item-text>
          ${row.preview && !row.tone
            ? html`<nuxy-list-item-meta>${row.preview}</nuxy-list-item-meta>`
            : nothing}
        </nuxy-list-item-body>
        ${row.tone
          ? html`<nuxy-tag variant=${TONE_VARIANT[row.tone]}>${row.kindLabel}</nuxy-tag>`
          : nothing}
      </nuxy-list-item>
    `
  }

  private renderDetail(c: DevToolkitController): TemplateResult | typeof nothing {
    const detail = c.detail
    const row = c.selected
    if (!detail || !row) return nothing
    return html`
      <div
        style="box-sizing:border-box;display:flex;flex-direction:column;gap:var(--space-2);height:100%;padding:var(--space-3);overflow:auto"
        ${ref(this.detailBinding.bind)}
      >
        <nuxy-heading level="3">${detail.label}</nuxy-heading>
        ${row.tone
          ? html`<nuxy-alert variant=${row.tone === 'error' ? 'danger' : 'warning'}
              >${detail.text}</nuxy-alert
            >`
          : detail.pending
            ? html`<nuxy-shimmer-text size="sm" text=${detail.text}></nuxy-shimmer-text>`
            : html`<nuxy-code-block
                .code=${detail.text}
                language=${detail.language}
                show-copy="false"
              ></nuxy-code-block>`}
      </div>
    `
  }

  protected updated(): void {
    this.detailBinding.schedule()
  }

  render(): TemplateResult | typeof nothing {
    const c = this.controller
    if (!c) return nothing
    this.style.direction = c.t.dir
    const rows = c.rows
    const index = Math.min(c.state.selectedIndex, rows.length - 1)
    const crumbs = c.crumbs
    return html`
      ${crumbs.length
        ? html`<nuxy-breadcrumb
            items=${JSON.stringify(crumbs.map((label) => ({ label })))}
          ></nuxy-breadcrumb>`
        : nothing}
      <nuxy-two-panel min-scale="1/4" default-position="2/5">
        <div slot="left">
          <nuxy-list active-index=${index}>
            ${rows.map((row, i) => this.renderRow(row, i === index))}
          </nuxy-list>
        </div>
        <div slot="right">${this.renderDetail(c)}</div>
      </nuxy-two-panel>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-tool-dev-toolkit': NuxyToolDevToolkitElement
  }
}
