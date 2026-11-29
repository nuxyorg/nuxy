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
import { smoothScrollInlineIntoView } from '../ui-default/src/hooks/scroll-inline.ts'
import { FileConverterController } from './controller.ts'
import { pageCounter, previewPropertyRows } from './utils/preview.ts'
import type { FilePreview } from './types.ts'

const STYLES = html`<style>
  nuxy-tool-file-converter {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
  }
  nuxy-tool-file-converter .fc-left {
    display: flex;
    flex-direction: column;
    min-height: 0;
    height: 100%;
  }
  nuxy-tool-file-converter .fc-right {
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    height: 100%;
    padding: var(--space-3);
    overflow: hidden;
  }
  nuxy-tool-file-converter .fc-stage {
    position: relative;
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: var(--radius-lg);
    background: var(--surface-overlay);
    padding: var(--space-3);
    overflow: hidden;
  }
  /* Solid pill: it sits on top of the image, so a translucent chip would vanish. */
  nuxy-tool-file-converter .fc-counter {
    position: absolute;
    top: var(--space-2);
    right: var(--space-2);
    z-index: 1;
    padding: 2px var(--space-3);
    border-radius: var(--radius-xl);
    background: var(--bg-base);
    /* The border tokens (~12%) disappear over busy images; derive from the text color. */
    border: 1px solid color-mix(in srgb, var(--text-primary) 35%, transparent);
    box-shadow: 0 2px 8px var(--shadow-dark);
    color: var(--text-primary);
    font-size: var(--font-sm);
    line-height: 1.4;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    pointer-events: none;
  }
  nuxy-tool-file-converter .fc-stage img {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
  }
  nuxy-tool-file-converter .fc-icon-stage {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--space-3);
    color: var(--text-secondary);
    text-align: center;
    padding: var(--space-4);
  }
  nuxy-tool-file-converter .fc-icon-stage .fc-file-name {
    font-size: var(--font-sm);
    color: var(--text-primary);
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  nuxy-tool-file-converter .fc-result-banner {
    padding: var(--space-2) var(--space-3);
    font-size: var(--font-sm);
    color: var(--text-secondary);
    word-break: break-all;
  }
  nuxy-tool-file-converter .fc-text-preview {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    width: 100%;
  }
  nuxy-tool-file-converter .fc-thumbs {
    display: flex;
    justify-content: safe center;
    gap: var(--space-2);
    overflow-x: auto;
    /* Keyboard (←/→) and the wheel drive it; the native bar only adds clutter. */
    scrollbar-width: none;
    padding: var(--space-1) var(--space-1);
    scroll-padding-inline: var(--space-1);
    flex-shrink: 0;
  }
  nuxy-tool-file-converter .fc-thumbs::-webkit-scrollbar {
    display: none;
  }
  nuxy-tool-file-converter .fc-thumb {
    flex: 0 0 auto;
    width: 52px;
    height: 52px;
    border-radius: var(--radius-md);
    overflow: hidden;
    border: 2px solid transparent;
    background: var(--surface-overlay);
    padding: 0;
    cursor: pointer;
  }
  nuxy-tool-file-converter .fc-thumb[data-active='true'] {
    border-color: var(--color-accent);
  }
  nuxy-tool-file-converter .fc-thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  nuxy-tool-file-converter .fc-thumb-fallback {
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: var(--font-xs);
    color: var(--text-muted);
  }
</style>`

@customElement('nuxy-tool-file-converter')
export class NuxyToolFileConverterElement extends LitElement implements NuxyToolElement {
  protected createRenderRoot(): this {
    return this
  }

  @property({ type: String })
  declare committedQuery: string
  @property({ type: String })
  declare extensionId: string

  private controller: FileConverterController | null = null
  private lastPreviewIndex = -1
  private activeThumb: HTMLElement | null = null
  private activeThumbRef = (el: Element | undefined): void => {
    this.activeThumb = el instanceof HTMLElement ? el : null
  }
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
    this.controller = new FileConverterController(() => this.requestUpdate())
    this.controller.connect()
    if (this._query) this.controller.setQuery(this._query)
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    this.controller?.disconnect()
    this.controller = null
  }

  /**
   * Keeps the active thumbnail visible with one thumbnail of look-ahead in the
   * direction of travel, gliding like the vertical lists do.
   */
  protected updated(): void {
    const i = this.controller?.state.previewIndex ?? -1
    const prev = this.lastPreviewIndex
    if (i === prev) return
    this.lastPreviewIndex = i
    const thumb = this.activeThumb
    const strip = thumb?.parentElement
    if (!thumb || !strip) return
    smoothScrollInlineIntoView(thumb, strip, {
      bias: prev < 0 ? undefined : i > prev ? 'right' : 'left',
      instant: prev < 0,
    })
  }

  /** A vertical wheel scrolls the horizontal strip. */
  private onThumbsWheel = (e: WheelEvent): void => {
    if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return
    const el = e.currentTarget as HTMLElement
    if (el.scrollWidth <= el.clientWidth) return
    e.preventDefault()
    el.scrollLeft += e.deltaY
  }

  render(): TemplateResult | typeof nothing {
    const c = this.controller
    if (!c) return nothing
    const t = c.t.t
    const { input, error, missing } = c.state

    if (!input) {
      return html`
        ${STYLES}
        <nuxy-empty-state
          icon="refresh"
          message=${t('empty.title')}
          hint=${t('empty.hint')}
        ></nuxy-empty-state>
      `
    }

    return html`
      ${STYLES}
      <nuxy-two-panel min-scale="1/4" default-position="2/5" style="flex:1;min-height:0">
        <div slot="left" class="fc-left">${this.renderLeft(c, t)}</div>
        <div slot="right" class="fc-right">${this.renderRight(c, t)}</div>
      </nuxy-two-panel>
      ${error
        ? html`<nuxy-alert variant=${missing ? 'warning' : 'error'}>${error}</nuxy-alert>`
        : nothing}
    `
  }

  private renderLeft(
    c: FileConverterController,
    t: (k: string, v?: Record<string, string | number>, n?: number) => string
  ): TemplateResult {
    const { phase, input } = c.state
    const targets = c.targets
    return html`
      <nuxy-section-header
        label=${phase === 'converting' ? t('status.converting') : t('section.targets')}
        description=${input
          ? `${
              input.paths.length > 1
                ? t('batch.images', { count: input.paths.length }, input.paths.length)
                : input.name
            } · ${t(`family.${input.family}`)}`
          : ''}
      ></nuxy-section-header>
      ${targets.length === 0
        ? html`<nuxy-empty-state message=${t('status.noTargets')}></nuxy-empty-state>`
        : html`
            <nuxy-list active-index=${c.state.selectedIndex}>
              ${targets.map(
                (row, idx) => html`
                  <nuxy-list-item
                    ?active=${idx === c.state.selectedIndex}
                    @click=${() => c.setSelectedIndex(idx)}
                    @dblclick=${() => {
                      c.setSelectedIndex(idx)
                      void c.convertSelected()
                    }}
                  >
                    <nuxy-list-item-body>
                      <nuxy-text>${row.label}</nuxy-text>
                    </nuxy-list-item-body>
                    <nuxy-list-item-actions>
                      <nuxy-text size="xs" variant="muted"
                        >${row.mode === 'each'
                          ? `×${c.state.input?.paths.length ?? ''}`
                          : row.mode === 'archive'
                            ? '.zip'
                            : `.${row.ext}`}</nuxy-text
                      >
                    </nuxy-list-item-actions>
                  </nuxy-list-item>
                `
              )}
            </nuxy-list>
          `}
    `
  }

  private renderRight(
    c: FileConverterController,
    t: (k: string, v?: Record<string, string | number>, n?: number) => string
  ): TemplateResult {
    const { preview, outputPath, phase, input, previewIndex } = c.state
    const title = phase === 'done' && outputPath ? t('section.result') : t('section.preview')
    const thumbs = input?.thumbs ?? []
    const paths = input?.paths ?? []
    const counter = pageCounter(previewIndex, paths.length)
    return html`
      ${outputPath
        ? html`<div class="fc-result-banner">${t('status.done', { path: outputPath })}</div>`
        : nothing}
      ${paths.length > 1
        ? html`<div class="fc-thumbs" @wheel=${this.onThumbsWheel}>
            ${paths.map(
              (path, idx) => html`
                <button
                  type="button"
                  class="fc-thumb"
                  data-active=${idx === previewIndex ? 'true' : 'false'}
                  ${idx === previewIndex ? ref(this.activeThumbRef) : nothing}
                  title=${path.split('/').pop() ?? path}
                  @click=${() => void c.selectPage(idx)}
                >
                  ${thumbs[idx]
                    ? html`<img src=${thumbs[idx]!} alt="" draggable="false" />`
                    : html`<div class="fc-thumb-fallback">${idx + 1}</div>`}
                </button>
              `
            )}
          </div>`
        : nothing}
      <div class="fc-stage">
        ${counter
          ? html`<span class="fc-counter">${t('preview.position', counter)}</span>`
          : nothing}
        ${preview ? this.renderPreview(preview, t) : this.renderPreviewEmpty(t)}
      </div>
      ${preview
        ? html`<nuxy-properties-panel
            title=${title}
            rows=${JSON.stringify(previewPropertyRows(preview, t))}
          ></nuxy-properties-panel>`
        : nothing}
    `
  }

  private renderPreviewEmpty(
    t: (k: string, v?: Record<string, string | number>, n?: number) => string
  ): TemplateResult {
    return html`<nuxy-empty-state message=${t('preview.none')}></nuxy-empty-state>`
  }

  private renderPreview(
    preview: FilePreview,
    t: (k: string, v?: Record<string, string | number>, n?: number) => string
  ): TemplateResult {
    if (preview.kind === 'missing') {
      return html`<nuxy-empty-state message=${t('preview.missing')}></nuxy-empty-state>`
    }
    if (preview.kind === 'image') {
      return html`<img src=${preview.url} alt=${preview.name} draggable="false" />`
    }
    if (preview.kind === 'text') {
      return html`
        <div class="fc-text-preview">
          <nuxy-code-block
            .code=${preview.text}
            language=${preview.ext || 'text'}
            show-copy="false"
          ></nuxy-code-block>
          ${preview.truncated
            ? html`<nuxy-text size="sm" variant="muted">${t('preview.truncated')}</nuxy-text>`
            : nothing}
        </div>
      `
    }
    // icon
    return html`
      <div class="fc-icon-stage">
        <nuxy-icon name=${preview.icon} size="48"></nuxy-icon>
        <div class="fc-file-name">${preview.name}</div>
        ${preview.hintKey
          ? html`<nuxy-text size="sm" variant="muted">${t(preview.hintKey)}</nuxy-text>`
          : nothing}
      </div>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-tool-file-converter': NuxyToolFileConverterElement
  }
}
