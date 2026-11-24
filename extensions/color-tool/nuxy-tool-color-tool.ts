import {
  LitElement,
  html,
  nothing,
  customElement,
  property,
  type TemplateResult,
} from '@nuxyorg/core'
import type { NuxyToolElement, QueryAttachment } from '@nuxyorg/core'
import { ColorToolController, type Row } from './controller.ts'
import { formatColor } from './utils/format.ts'

const TONE_VARIANT = { success: 'green', warning: 'orange', error: 'red' } as const

/** A swatch's background is the data it shows, so it is set inline (not a theme color). */
const swatchStyle = (color: string, height: string) =>
  `box-sizing:border-box;width:100%;height:${height};border-radius:var(--radius-lg);border:1px solid var(--border-subtle);background:${color}`

@customElement('nuxy-tool-color-tool')
export class NuxyToolColorToolElement extends LitElement implements NuxyToolElement {
  protected createRenderRoot(): this {
    return this
  }

  @property({ type: String })
  declare committedQuery: string
  @property({ type: String })
  declare extensionId: string

  private controller: ColorToolController | null = null
  private _query = ''
  private _attachments: QueryAttachment[] = []
  private _appliedDeeplink = ''

  get query(): string {
    return this._query
  }

  set query(value: string) {
    this._query = value ?? ''
    this.controller?.setQuery(this._query)
  }

  /** Omnibar attachments (`NuxyToolElement.attachments`); the first image gives a palette. */
  get attachments(): QueryAttachment[] {
    return this._attachments
  }

  set attachments(value: QueryAttachment[] | null | undefined) {
    this._attachments = Array.isArray(value) ? value : []
    this.controller?.setAttachments(this._attachments)
  }

  connectedCallback(): void {
    super.connectedCallback()
    this.style.display = 'flex'
    this.style.flexDirection = 'column'
    this.style.flex = '1'
    this.style.minHeight = '0'
    this.controller = new ColorToolController(() => this.requestUpdate())
    this.controller.connect()
    this.controller.setQuery(this._query)
    this.controller.setAttachments(this._attachments)
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    this.controller?.disconnect()
    this.controller = null
  }

  /** A deeplink path (`nuxy://com.nuxy.color-tool/ff8800`) only fills the omnibar. */
  protected updated(): void {
    const committed = this.committedQuery ?? ''
    if (!committed || committed === this._query || committed === this._appliedDeeplink) return
    this._appliedDeeplink = committed
    this.controller?.applyDeeplink(committed)
  }

  private renderRow(row: Row, active: boolean, first: boolean, c: ColorToolController) {
    return html`
      ${first
        ? html`<nuxy-section-header label=${c.t.t(`section.${row.section}`)}></nuxy-section-header>`
        : nothing}
      <nuxy-list-item ?active=${active}>
        ${row.color
          ? html`<nuxy-item-leading
              size="sm"
              .color=${formatColor(row.color, 'rgb')}
            ></nuxy-item-leading>`
          : nothing}
        <nuxy-list-item-body>
          <nuxy-list-item-text>${row.label}</nuxy-list-item-text>
          <nuxy-list-item-meta>${row.block ? (row.meta ?? '') : row.value}</nuxy-list-item-meta>
        </nuxy-list-item-body>
        ${row.meta && !row.block
          ? html`<nuxy-tag variant=${row.tone ? TONE_VARIANT[row.tone] : 'default'}
              >${row.meta}</nuxy-tag
            >`
          : nothing}
      </nuxy-list-item>
    `
  }

  private renderDetail(c: ColorToolController): TemplateResult {
    const row = c.selected
    const current = c.current
    const shown = row?.color ?? current
    return html`
      <div
        style="box-sizing:border-box;display:flex;flex-direction:column;gap:var(--space-3);height:100%;padding:var(--space-3);overflow:auto"
      >
        ${current
          ? html`<div style=${swatchStyle(formatColor(current, 'rgb'), '96px')}></div>`
          : nothing}
        ${shown && shown !== current
          ? html`<div style=${swatchStyle(formatColor(shown, 'rgb'), '48px')}></div>`
          : nothing}
        ${row
          ? html`<nuxy-heading level="3">${row.label}</nuxy-heading>
              <nuxy-code-block
                .code=${row.value}
                language="text"
                show-copy="false"
              ></nuxy-code-block>`
          : nothing}
      </div>
    `
  }

  render(): TemplateResult | typeof nothing {
    const c = this.controller
    if (!c) return nothing
    const t = c.t.t
    this.style.direction = c.t.dir
    const notice = c.state.notice
      ? html`<nuxy-alert variant="warning">${c.state.notice}</nuxy-alert>`
      : nothing
    const rows = c.rows
    if (rows.length === 0) {
      const invalid = c.parsed.kind === 'invalid'
      if (c.state.imageStatus === 'loading') {
        return html`${notice}<nuxy-loading-state
            message=${t('image.loading')}
          ></nuxy-loading-state>`
      }
      return html`${notice}<nuxy-empty-state
          title=${invalid ? t('empty.invalid') : t('empty.title')}
          message=${t('empty.message')}
        ></nuxy-empty-state>`
    }
    const index = Math.min(c.state.selectedIndex, rows.length - 1)
    return html`
      ${notice}
      <nuxy-two-panel min-scale="1/4" default-position="1/3">
        <div slot="left">${this.renderDetail(c)}</div>
        <div slot="right">
          <nuxy-list active-index=${index}>
            ${rows.map((row, i) =>
              this.renderRow(row, i === index, i === 0 || rows[i - 1].section !== row.section, c)
            )}
          </nuxy-list>
        </div>
      </nuxy-two-panel>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-tool-color-tool': NuxyToolColorToolElement
  }
}
