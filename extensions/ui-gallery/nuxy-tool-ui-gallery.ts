import {
  LitElement,
  html,
  nothing,
  customElement,
  property,
  type TemplateResult,
} from '@nuxyorg/core'
import type { NuxyToolElement } from '@nuxyorg/core'
import { UiGalleryController } from './controller.ts'
import { renderDemo } from './demos.ts'

@customElement('nuxy-tool-ui-gallery')
export class NuxyToolUiGalleryElement extends LitElement implements NuxyToolElement {
  protected createRenderRoot(): this {
    return this
  }

  @property({ type: String })
  declare committedQuery: string
  @property({ type: String })
  declare extensionId: string

  private controller: UiGalleryController | null = null
  private _keyActions: unknown = null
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
    this.controller = new UiGalleryController(() => this.requestUpdate())
    if (this._query) this.controller.setQuery(this._query)
    const KeyActionsController = (window.UI as Record<string, unknown> | undefined)
      ?.KeyActionsController as
      | (new (host: LitElement, getter: () => unknown[]) => unknown)
      | undefined
    if (KeyActionsController) {
      this._keyActions = new KeyActionsController(
        this,
        () => this.controller?.getKeyActions() ?? []
      )
    }
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    this.controller = null
    this._keyActions = null
  }

  render(): TemplateResult | typeof nothing {
    const c = this.controller
    if (!c) return nothing
    const entries = c.filtered
    const active = c.active
    const { activeIndex } = c.state

    return html`
      <style>
        nuxy-tool-ui-gallery {
          display: flex;
          flex-direction: column;
          flex: 1;
          min-height: 0;
        }
        .ui-gallery__pane {
          height: 100%;
          overflow-y: auto;
          box-sizing: border-box;
        }
        .ui-gallery__demo {
          display: flex;
          flex-direction: column;
          gap: var(--space-2);
          padding: var(--space-3);
        }
        .ui-gallery__example {
          display: flex;
          flex-direction: column;
          gap: var(--space-2);
          margin-bottom: var(--space-3);
        }
        .ui-gallery__row {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: var(--space-2);
        }
        .ui-gallery__fixed {
          height: 120px;
          border: 1px solid var(--border-default);
          border-radius: var(--radius-md);
        }
      </style>
      <nuxy-two-panel min-scale="1/4" default-position="1/3">
        <div slot="left" class="ui-gallery__pane">
          ${entries.length
            ? html`<nuxy-list active-index=${activeIndex}>
                ${entries.map(
                  (e, i) =>
                    html`<nuxy-list-item
                      ?active=${i === activeIndex}
                      @click=${() => c.setActiveIndex(i)}
                    >
                      <nuxy-list-item-body>
                        <nuxy-list-item-text>${e.label}</nuxy-list-item-text>
                      </nuxy-list-item-body>
                      <nuxy-list-item-meta
                        >${e.deprecated
                          ? html`<nuxy-text size="xs" variant="danger">Deprecated</nuxy-text>`
                          : e.category}</nuxy-list-item-meta
                      >
                    </nuxy-list-item>`
                )}
              </nuxy-list>`
            : html`<nuxy-empty-state
                title="No components"
                message="Nothing matches the search."
              ></nuxy-empty-state>`}
        </div>
        <div slot="right" class="ui-gallery__pane">
          ${active
            ? html`<div class="ui-gallery__demo">
                <nuxy-heading level="3">${active.label}</nuxy-heading>
                <nuxy-text variant="muted" mono>&lt;${active.tag}&gt;</nuxy-text>
                ${active.deprecated
                  ? html`<nuxy-alert variant="warning"
                      >Deprecated: unused and scheduled for removal. nuxy doctor rejects it outside
                      ui-default.</nuxy-alert
                    >`
                  : nothing}
                ${renderDemo(active.id)}
              </div>`
            : nothing}
        </div>
      </nuxy-two-panel>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-tool-ui-gallery': NuxyToolUiGalleryElement
  }
}
