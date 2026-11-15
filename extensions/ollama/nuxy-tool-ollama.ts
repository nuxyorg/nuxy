import {
  LitElement,
  html,
  nothing,
  customElement,
  property,
  query as queryDecorator,
  type PropertyValues,
  type TemplateResult,
} from '@nuxyorg/core'
import type { NuxyToolElement, QueryAttachment } from '@nuxyorg/core'
import { OllamaController } from './controller.ts'
import { isNearBottom } from './utils/chat-scroll.ts'
import { attachmentThumbUrl } from './utils/vision.ts'

const THUMB_STYLE =
  'max-width:160px; max-height:120px; object-fit:contain; border-radius:var(--radius-md); background:var(--surface-overlay);'

@customElement('nuxy-tool-ollama')
export class NuxyToolOllamaElement extends LitElement implements NuxyToolElement {
  protected createRenderRoot(): this {
    return this
  }

  @property({ type: String })
  declare extensionId: string

  private controller: OllamaController | null = null
  private _query = ''
  private _committedQuery = ''
  private _attachments: QueryAttachment[] = []
  /** Follows new messages to the bottom until the user scrolls away manually. */
  private _stickToBottom = true
  private _scrollRaf: number | null = null

  @queryDecorator('.nuxy-tool-ollama__messages')
  declare private _messagesEl: HTMLElement | null

  connectedCallback(): void {
    super.connectedCallback()
    this.style.display = 'flex'
    this.style.flexDirection = 'column'
    this.style.height = '100%'
    this.style.gap = 'var(--space-2)'
    this.style.padding = 'var(--space-2)'
    this.style.boxSizing = 'border-box'
    this.controller = new OllamaController(() => this.requestUpdate())
    this.controller.connect()
    if (this._query) this.controller.setQuery(this._query)
    // The tool host sets attachments before mounting: these came with opening the tool.
    this.controller.setAttachments(this._attachments, { handoff: true })
    if (this._committedQuery) this.controller.handleCommittedQuery(this._committedQuery)
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    this.controller?.disconnect()
    this.controller = null
    if (this._scrollRaf !== null) {
      cancelAnimationFrame(this._scrollRaf)
      this._scrollRaf = null
    }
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

  get committedQuery(): string {
    return this._committedQuery
  }

  /** Also carries the `ask?q=…` deeplink path (e.g. "Ask AI about the text" from Image Actions). */
  set committedQuery(value: string) {
    const next = value ?? ''
    if (this._committedQuery === next) return
    this._committedQuery = next
    this.controller?.handleCommittedQuery(next)
  }

  /** Omnibar attachments (`NuxyToolElement.attachments`): images for a vision model. */
  get attachments(): QueryAttachment[] {
    return this._attachments
  }

  set attachments(value: QueryAttachment[] | null | undefined) {
    this._attachments = Array.isArray(value) ? value : []
    this.controller?.setAttachments(this._attachments)
    this.requestUpdate()
  }

  protected updated(changed: PropertyValues): void {
    super.updated(changed)
    if (!this._stickToBottom) return
    // Child message elements (markdown, streaming text) update their own shadow
    // DOM asynchronously, so scrollHeight isn't final yet — defer to next frame.
    if (this._scrollRaf !== null) cancelAnimationFrame(this._scrollRaf)
    this._scrollRaf = requestAnimationFrame(() => {
      this._scrollRaf = null
      if (this._stickToBottom && this._messagesEl) {
        this._messagesEl.scrollTop = this._messagesEl.scrollHeight
      }
    })
  }

  private handleMessagesScroll(e: Event): void {
    this._stickToBottom = isNearBottom(e.currentTarget as HTMLElement)
  }

  render(): TemplateResult | typeof nothing {
    if (!this.controller) return nothing
    const { messages, loading, error, queuedMessage } = this.controller.state
    const t = this.controller.t.t

    return html`
      ${this.renderVisionAlert()}
      ${error ? html`<nuxy-alert variant="danger">${error}</nuxy-alert>` : nothing}
      ${queuedMessage
        ? html`<nuxy-alert variant="info"
            >${t('alert.queued', { message: queuedMessage })}</nuxy-alert
          >`
        : nothing}
      <div
        class="nuxy-tool-ollama__messages"
        style="flex:1; min-height:0; overflow-y:auto; display:flex; flex-direction:column; gap:var(--space-2);"
        @scroll=${(e: Event) => this.handleMessagesScroll(e)}
      >
        ${messages.length === 0 && !loading
          ? html`<nuxy-empty-state
              message=${t('empty.message')}
              hint=${t('empty.hint')}
            ></nuxy-empty-state>`
          : messages.map((msg, idx) => {
              const isStreaming = loading && idx === messages.length - 1
              const thumbs = msg.role === 'user' ? (msg.thumbs ?? []) : []
              return html`${thumbs.length
                  ? html`<div
                      style="align-self:flex-end; display:flex; gap:var(--space-1); flex-wrap:wrap; justify-content:flex-end;"
                    >
                      ${thumbs.map((src) => html`<img src=${src} alt="" style=${THUMB_STYLE} />`)}
                    </div>`
                  : nothing}<nuxy-chat-message
                  sender=${msg.role}
                  content=${msg.content}
                  model=${msg.model ?? ''}
                  ?loading=${isStreaming}
                  >${msg.role === 'assistant' &&
                  msg.content &&
                  !isStreaming &&
                  idx === messages.length - 1
                    ? this.renderShortcutChips()
                    : nothing}</nuxy-chat-message
                >`
            })}
        ${loading && messages.at(-1)?.role !== 'assistant'
          ? html`<div style="align-self:flex-start; opacity:0.5; font-size:var(--font-sm);">…</div>`
          : nothing}
      </div>
      ${this.renderPendingImages()}
    `
  }

  /** Thumbnail of the image that goes out with the next message (above the omnibar). */
  /**
   * Shortcut chips on the last assistant reply, the message Ctrl+C / Ctrl+R act on.
   * Same look as the status bar; clicking runs the same handler as the key.
   */
  private renderShortcutChips(): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    return html`<nuxy-shortcut-hint slot="actions">
      <span
        class="nuxy-shortcut-action"
        title=${t('actions.copyLastMessage')}
        @click=${() => c.handleCopyLastMessage()}
        ><nuxy-icon name="copy" size="12"></nuxy-icon><nuxy-kbd keys="⌃"></nuxy-kbd
        ><nuxy-kbd keys="C"></nuxy-kbd
      ></span>
      ${c.canRetry
        ? html`<nuxy-shortcut-sep></nuxy-shortcut-sep>
            <span
              class="nuxy-shortcut-action"
              title=${t('actions.retry')}
              @click=${() => void c.handleRetry()}
              ><nuxy-icon name="refresh" size="12"></nuxy-icon><nuxy-kbd keys="⌃"></nuxy-kbd
              ><nuxy-kbd keys="R"></nuxy-kbd
            ></span>`
        : nothing}
    </nuxy-shortcut-hint>`
  }

  private renderPendingImages(): TemplateResult | typeof nothing {
    const c = this.controller!
    const pending = c.state.pendingImages
    if (pending.length === 0) return nothing
    return html`
      <div
        class="nuxy-tool-ollama__pending"
        style="display:flex; align-items:center; gap:var(--space-2); flex:0 0 auto;"
      >
        ${pending.map(
          (a) =>
            html`<img
              src=${attachmentThumbUrl(a.path)}
              alt=""
              style="max-height:64px; max-width:96px; object-fit:contain; border-radius:var(--radius-md); background:var(--surface-overlay);"
            />`
        )}
        <nuxy-text size="xs" variant="muted">${c.t.t('vision.attached')}</nuxy-text>
      </div>
    `
  }

  /** "This model can't process images" + quick picker of installed vision models. */
  private renderVisionAlert(): TemplateResult | typeof nothing {
    const c = this.controller!
    const { visionAlert, visionModels, pickerIndex } = c.state
    if (!visionAlert) return nothing
    const t = c.t.t
    const model = c.activeModel
    if (visionModels.length === 0) {
      return html`<nuxy-alert variant="warning">${t('vision.noModels', { model })}</nuxy-alert>`
    }
    return html`
      <nuxy-alert variant="warning">${t('vision.notSupported', { model })}</nuxy-alert>
      <nuxy-section-header label=${t('vision.pickerTitle')}></nuxy-section-header>
      <nuxy-list active-index=${pickerIndex} style="flex:0 0 auto;">
        ${visionModels.map(
          (m, idx) => html`
            <nuxy-list-item ?active=${idx === pickerIndex} @click=${() => c.pickVisionModel(m)}>
              <nuxy-item-leading size="md"><nuxy-icon name="image"></nuxy-icon></nuxy-item-leading>
              <nuxy-list-item-body>
                <nuxy-list-item-text>${m}</nuxy-list-item-text>
              </nuxy-list-item-body>
            </nuxy-list-item>
          `
        )}
      </nuxy-list>
    `
  }
}
