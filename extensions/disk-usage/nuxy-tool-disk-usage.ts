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
import { DiskUsageController, type PropRow, type Row } from './controller.ts'

@customElement('nuxy-tool-disk-usage')
export class NuxyToolDiskUsageElement extends LitElement implements NuxyToolElement {
  protected createRenderRoot(): this {
    return this
  }

  @property({ type: String })
  declare committedQuery: string
  @property({ type: String })
  declare extensionId: string

  private controller: DiskUsageController | null = null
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
    this.controller = new DiskUsageController(() => this.requestUpdate())
    this.controller.connect()
    if (this._query) this.controller.setQuery(this._query)
  }

  /** Right slot: measured so → only focuses a panel that actually scrolls. */
  private detailBinding = new DetailPanelBinding(() => this.controller?.detailPanel)

  updated(): void {
    this.detailBinding.schedule()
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
    const listFooter = c.listFooterLines()
    const header = html`
      ${c.scanning ? html`<nuxy-progress-bar size="sm"></nuxy-progress-bar>` : nothing}
      ${c.notices.map((n) => html`<nuxy-alert variant=${n.variant}>${n.text}</nuxy-alert>`)}
      ${c.headerText
        ? html`<nuxy-section-header label=${c.headerText}></nuxy-section-header>`
        : nothing}
    `
    const rows = c.rows
    if (rows.length === 0) {
      return html`${header}<nuxy-empty-state message=${c.emptyText}></nuxy-empty-state>`
    }
    const index = c.selectedIndex
    const selected = c.selected
    const notes = c.scanDetailNotes()
    return html`
      ${header}
      <style>
        nuxy-tool-disk-usage .du-pane {
          display: flex;
          flex-direction: column;
          justify-content: space-between;
          height: 100%;
          min-height: 0;
        }
        nuxy-tool-disk-usage .du-pane__body {
          flex: 1;
          min-height: 0;
          overflow-y: auto;
        }
        nuxy-tool-disk-usage .du-panel-meta {
          flex-shrink: 0;
          padding: var(--space-3) var(--space-4);
          font-size: var(--font-xs);
          color: var(--text-secondary);
          display: flex;
          flex-direction: column;
          gap: var(--space-1);
          border-top: 1px solid var(--panel-divider, var(--border));
        }
      </style>
      <nuxy-two-panel min-scale="1/4" default-position="3/5">
        <div slot="left">
          <div class="du-pane">
            <div class="du-pane__body">
              <nuxy-list active-index=${index}>
                ${rows.map((row, i) => this.renderRow(c, row, i === index))}
              </nuxy-list>
            </div>
            ${listFooter.length
              ? html`<div class="du-panel-meta">
                  ${listFooter.map((line) => html`<div>${line}</div>`)}
                </div>`
              : nothing}
          </div>
        </div>
        <div slot="right">
          <div class="du-pane">
            <div class="du-pane__body" ${ref(this.detailBinding.bind)}>
              ${selected ? this.renderDetails(c, selected) : nothing}
            </div>
            ${notes.length
              ? html`<div class="du-panel-meta">
                  ${notes.map((line) => html`<div>${line}</div>`)}
                </div>`
              : nothing}
          </div>
        </div>
      </nuxy-two-panel>
    `
  }

  private renderRow(c: DiskUsageController, row: Row, active: boolean): TemplateResult {
    const t = c.t.t
    const size = c.rowSize(row)
    const share = row.kind === 'partition' ? c.partitionShare(row.partition) : null
    const elevated =
      row.kind === 'candidate' && row.view.plan?.kind === 'command' && row.view.plan.elevated
    return html`
      <nuxy-list-item ?active=${active}>
        <nuxy-list-item-body>
          <nuxy-list-item-text ?active=${active}>${c.rowTitle(row)}</nuxy-list-item-text>
          <nuxy-list-item-meta>${c.rowMeta(row)}</nuxy-list-item-meta>
          ${share !== null
            ? html`<nuxy-progress-bar
                size="sm"
                value=${Math.round(share * 100)}
                max="100"
              ></nuxy-progress-bar>`
            : nothing}
        </nuxy-list-item-body>
        ${row.kind === 'entry' && row.entry.blocked
          ? html`<nuxy-tag variant="orange">${t('detail.protected')}</nuxy-tag>`
          : nothing}
        ${elevated ? html`<nuxy-tag variant="blue">pkexec</nuxy-tag>` : nothing}
        ${size
          ? html`<nuxy-tag variant=${row.kind === 'partition' ? 'green' : ''}
              >${row.kind === 'partition'
                ? `${size} ${t('detail.free').toLowerCase()}`
                : size}</nuxy-tag
            >`
          : nothing}
      </nuxy-list-item>
    `
  }

  private panel(title: string, rows: PropRow[]): TemplateResult | typeof nothing {
    if (rows.length === 0) return nothing
    return html`<nuxy-card-body>
      <nuxy-properties-panel
        title=${title}
        max-lines="40"
        rows=${JSON.stringify(rows)}
      ></nuxy-properties-panel>
    </nuxy-card-body>`
  }

  private renderDetails(c: DiskUsageController, row: Row): TemplateResult | typeof nothing {
    const t = c.t.t
    const title =
      row.kind === 'reclaimable'
        ? t('view.reclaimable')
        : row.kind === 'candidate'
          ? t(`candidate.${row.view.id}.title`)
          : row.name
    return this.panel(title, c.detailRows(row))
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-tool-disk-usage': NuxyToolDiskUsageElement
  }
}
