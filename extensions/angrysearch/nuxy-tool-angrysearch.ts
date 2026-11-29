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
import { AngrysearchController } from './controller.ts'
import { selectEmptyState } from './utils.ts'
import { previewRows, unavailableMessage } from './preview-panel.ts'
import type { AngrysearchItem, FilePreview } from './types.ts'
import { DetailPanelBinding } from '../shared/detail-panel.ts'

@customElement('nuxy-tool-angrysearch')
export class NuxyToolAngrysearchElement extends LitElement implements NuxyToolElement {
  /** Right panel: measured so → / ↑↓ only show while it overflows. */
  private detailBinding = new DetailPanelBinding(() => this.controller?.detailPanel)

  @property({ type: String })
  declare committedQuery: string
  @property({ type: String })
  declare extensionId: string

  private controller: AngrysearchController | null = null
  private _query = ''

  protected createRenderRoot(): HTMLElement {
    return this
  }

  connectedCallback(): void {
    super.connectedCallback()
    this.style.display = 'flex'
    this.style.flexDirection = 'column'
    this.style.flex = '1'
    this.style.minHeight = '0'
    this.controller = new AngrysearchController(() => this.requestUpdate())
    this.controller.connect()
    if (this._query) this.controller.setQuery(this._query)
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    this.detailBinding.destroy()
    this.controller?.disconnect()
    this.controller = null
  }

  get query(): string {
    return this._query
  }

  set query(value: string) {
    const next = value ?? ''
    if (this._query === next) return
    this._query = next
    this.controller?.setQuery(next)
  }

  protected updated(): void {
    this.detailBinding.schedule()
  }

  render() {
    if (!this.controller) return nothing
    const { items, query, selectedIndex, status } = this.controller.state
    const t = this.controller.t.t

    const emptyState = selectEmptyState(status, query, items.length > 0, t)
    if (emptyState) {
      return html`<nuxy-empty-state
        message=${emptyState.message}
        hint=${emptyState.hint ?? ''}
      ></nuxy-empty-state>`
    }

    return html`
      <nuxy-two-panel min-scale="1/4" default-position="1/2" style="flex:1;min-height:0">
        <div slot="left">
          <nuxy-list active-index=${selectedIndex}>
            ${items.map((item, idx) => this.renderItem(item, idx))}
          </nuxy-list>
        </div>
        <div slot="right">${this.renderDetails()}</div>
      </nuxy-two-panel>
    `
  }

  private renderDetails(): TemplateResult | typeof nothing {
    const c = this.controller!
    const item = c.selectedItem
    if (!item) return nothing
    const { preview } = c.state
    const t = c.t.t
    return html`
      <div
        style="box-sizing:border-box;display:flex;flex-direction:column;gap:var(--space-4);height:100%;padding:var(--space-4);overflow:hidden"
      >
        <div style="flex:1 1 auto;min-height:0;overflow:auto" ${ref(this.detailBinding.bind)}>
          ${preview ? this.renderPreview(preview) : nothing}
        </div>
        <nuxy-properties-panel
          title=${t('preview.title')}
          rows=${JSON.stringify(previewRows(item, preview, t))}
        ></nuxy-properties-panel>
      </div>
    `
  }

  private renderPreview(preview: FilePreview): TemplateResult {
    const t = this.controller!.t.t
    const message = unavailableMessage(preview, t)
    if (message !== null || preview.kind === 'missing' || preview.kind === 'none') {
      return html`<nuxy-empty-state message=${message ?? ''}></nuxy-empty-state>`
    }
    if (preview.kind === 'image' || preview.kind === 'pdf') {
      return html`
        <div
          style="box-sizing:border-box;display:flex;align-items:center;justify-content:center;height:100%;padding:var(--space-3);border-radius:var(--radius-lg);background:var(--surface-overlay)"
        >
          <img
            src=${preview.dataUrl}
            alt=${t('preview.imageAlt')}
            style=${preview.kind === 'pdf'
              ? 'max-width:100%;max-height:100%;object-fit:contain;box-shadow:0 1px 4px rgb(0 0 0 / 0.35)'
              : 'max-width:100%;max-height:100%;object-fit:contain'}
          />
        </div>
      `
    }
    if (preview.kind === 'text') {
      return html`
        <nuxy-code-block
          .code=${preview.text}
          language=${preview.language}
          show-copy="false"
        ></nuxy-code-block>
        ${preview.truncated
          ? html`<nuxy-text size="sm" variant="muted">${t('preview.truncated')}</nuxy-text>`
          : nothing}
      `
    }
    const more = preview.total - preview.entries.length
    return html`
      <div style="display:flex;flex-direction:column;gap:var(--space-1)">
        ${preview.entries.length === 0
          ? html`<nuxy-text size="sm" variant="muted">${t('preview.emptyFolder')}</nuxy-text>`
          : nothing}
        ${preview.entries.map(
          (entry) => html`
            <div
              class="angrysearch-preview-entry"
              style="display:flex;align-items:center;gap:var(--space-2);min-width:0"
            >
              <nuxy-icon name=${entry.isDir ? 'folder' : 'file'} size="14"></nuxy-icon>
              <span
                style="font-size:var(--font-sm);overflow:hidden;text-overflow:ellipsis;white-space:nowrap"
                >${entry.name}</span
              >
            </div>
          `
        )}
        ${more > 0
          ? html`<nuxy-text size="sm" variant="muted"
              >${t('preview.moreEntries', { count: more }, more)}</nuxy-text
            >`
          : nothing}
      </div>
    `
  }

  private renderItem(item: AngrysearchItem, idx: number): TemplateResult {
    const selectedIndex = this.controller!.state.selectedIndex
    return html`
      <nuxy-list-item
        ?active=${idx === selectedIndex}
        @click=${() => this.controller?.setSelectedIndex(idx)}
      >
        <nuxy-item-leading size="md">
          <nuxy-icon name=${item.isDir ? 'folder' : 'file'}></nuxy-icon>
        </nuxy-item-leading>
        <nuxy-list-item-body>
          <nuxy-list-item-text ?active=${idx === selectedIndex}>${item.title}</nuxy-list-item-text>
          <nuxy-list-item-meta>${item.subtitle}</nuxy-list-item-meta>
        </nuxy-list-item-body>
      </nuxy-list-item>
    `
  }
}
