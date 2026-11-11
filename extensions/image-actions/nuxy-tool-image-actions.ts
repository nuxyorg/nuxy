import {
  LitElement,
  html,
  nothing,
  customElement,
  property,
  type TemplateResult,
} from '@nuxyorg/core'
import type { NuxyToolElement, QueryAttachment } from '@nuxyorg/core'
import { ImageActionsController, type VisibleParagraph } from './controller.ts'
import { attachmentThumbUrl } from './utils/attachment.ts'
import { formatBytes } from './utils/format.ts'

const SKELETON_WIDTHS = ['92%', '78%', '85%', '60%']

@customElement('nuxy-tool-image-actions')
export class NuxyToolImageActionsElement extends LitElement implements NuxyToolElement {
  protected createRenderRoot(): this {
    return this
  }

  @property({ type: String })
  declare committedQuery: string
  @property({ type: String })
  declare extensionId: string

  private controller: ImageActionsController | null = null
  private _query = ''
  private _attachments: QueryAttachment[] = []

  get query(): string {
    return this._query
  }

  set query(value: string) {
    const next = value ?? ''
    if (this._query === next) return
    this._query = next
    this.controller?.setQuery(next)
  }

  /** Omnibar attachments (`NuxyToolElement.attachments`); the first image is read. */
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
    this.controller = new ImageActionsController(() => this.requestUpdate())
    this.controller.connect()
    if (this._query) this.controller.setQuery(this._query)
    this.controller.setAttachments(this._attachments)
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
    const image = c.state.attachment
    if (!image) {
      return html`<nuxy-empty-state
        icon="image"
        message=${t('empty.noImage')}
        hint=${t('empty.noImageHint')}
      ></nuxy-empty-state>`
    }
    return html`
      <nuxy-two-panel min-scale="1/4" default-position="3/5">
        <div slot="left">${this.renderLeft()}</div>
        <div slot="right">${this.renderRight(image)}</div>
      </nuxy-two-panel>
    `
  }

  private renderLeft(): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const { status, paragraphs, packages, error } = c.state

    if (status === 'missing') {
      return html`<nuxy-alert variant="warning"
        >${t('error.missing', { packages: packages.join(' ') })}</nuxy-alert
      >`
    }
    if (status === 'error') {
      return html`<nuxy-alert variant="error"
        >${t('error.failed', { message: error ?? '' })}</nuxy-alert
      >`
    }
    if (status === 'loading' && paragraphs.length === 0) {
      return html`
        <nuxy-section-header label=${t('loading.ocr')}></nuxy-section-header>
        <div
          style="display:flex; flex-direction:column; gap:var(--space-2); padding:var(--space-3);"
        >
          ${SKELETON_WIDTHS.map(
            (w) => html`<nuxy-skeleton variant="text" width=${w}></nuxy-skeleton>`
          )}
        </div>
      `
    }
    const rows = c.visible
    if (rows.length === 0) {
      return html`<nuxy-empty-state
        message=${t('empty.noText')}
        hint=${t('empty.noTextHint')}
      ></nuxy-empty-state>`
    }
    const selecting = c.state.checked.length > 0
    return html`
      <nuxy-section-header label=${c.summary}></nuxy-section-header>
      <nuxy-list active-index=${c.state.listFocused ? c.state.selectedIndex : -1}>
        ${rows.map((row, idx) => this.renderRow(row, idx, selecting))}
      </nuxy-list>
    `
  }

  private renderRow(row: VisibleParagraph, idx: number, selecting: boolean): TemplateResult {
    const c = this.controller!
    const active = c.state.listFocused && idx === c.state.selectedIndex
    return html`
      <nuxy-list-item ?active=${active} @click=${() => c.setSelectedIndex(idx)}>
        ${selecting
          ? html`<nuxy-checkbox
              ?checked=${c.isChecked(row.index)}
              aria-label=${row.text.slice(0, 40)}
              @nuxy-checkbox-change=${() => {
                c.setSelectedIndex(idx)
                c.toggleCurrent()
              }}
              @click=${(e: Event) => e.stopPropagation()}
            ></nuxy-checkbox>`
          : nothing}
        <nuxy-list-item-body>
          <nuxy-text size="sm">${row.text}</nuxy-text>
        </nuxy-list-item-body>
      </nuxy-list-item>
    `
  }

  private renderRight(image: QueryAttachment): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const rows = [
      { label: t('detail.dimensions'), value: `${image.width} × ${image.height}` },
      { label: t('detail.size'), value: formatBytes(image.size, c.t.locale) },
    ]
    if (c.state.langs.length) {
      rows.push({ label: t('detail.languages'), value: c.state.langs.join(' + ') })
    }
    if (c.state.status === 'ok') {
      const chars = c.state.paragraphs.reduce((n, p) => n + p.length, 0)
      rows.push({ label: t('detail.characters'), value: String(chars) })
    }
    return html`
      <div
        style="display:flex; flex-direction:column; gap:var(--space-3); padding:var(--space-3); height:100%; box-sizing:border-box; min-height:0;"
      >
        <div
          style="flex:1 1 auto; min-height:0; display:flex; align-items:center; justify-content:center; border-radius:var(--radius-lg); background:var(--surface-overlay); padding:var(--space-2); overflow:hidden;"
        >
          <img
            src=${attachmentThumbUrl(image.path)}
            alt=""
            style="max-width:100%; max-height:100%; object-fit:contain;"
          />
        </div>
        <nuxy-properties-panel rows=${JSON.stringify(rows)}></nuxy-properties-panel>
      </div>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-tool-image-actions': NuxyToolImageActionsElement
  }
}
