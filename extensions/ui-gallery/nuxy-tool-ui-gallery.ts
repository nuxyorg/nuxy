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
    this.controller.syncSearchPlaceholder()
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
    this.controller?.disconnect()
    this.controller = null
    this._keyActions = null
  }

  render(): TemplateResult | typeof nothing {
    const c = this.controller
    if (!c) return nothing
    const t = c.t.t
    const active = c.active
    const { activeIndex } = c.state
    let index = 0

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
        /* Captions sit flush with the examples and the heading above them. */
        .ui-gallery__demo nuxy-section-header {
          padding-left: 0;
          padding-right: 0;
        }
        .ui-gallery__tag {
          font-family: var(--font-mono, monospace);
          font-size: var(--font-sm);
          color: var(--text-secondary);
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
        .ui-gallery__tiles {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: var(--space-2);
        }
        /* Grows and shrinks in place (no DOM change): the list highlight must follow. */
        .ui-gallery__grow {
          overflow: hidden;
          animation: ui-gallery-grow 3s var(--motion-ease-standard) infinite alternate;
        }
        :root[data-animations='off'] .ui-gallery__grow,
        :root[data-animations='reduced'] .ui-gallery__grow {
          animation: none;
          max-height: 4rem;
        }
        @keyframes ui-gallery-grow {
          0%,
          30% {
            max-height: 0;
          }
          70%,
          100% {
            max-height: 4rem;
          }
        }
        .ui-gallery__fixed {
          height: 120px;
          border: 1px solid var(--border-default);
          border-radius: var(--radius-md);
        }
      </style>
      <nuxy-two-panel min-scale="1/4" default-position="1/3">
        <div slot="left" class="ui-gallery__pane">
          ${c.groups.length
            ? html`<nuxy-list active-index=${activeIndex}>
                ${c.groups.map(
                  (group) => html`
                    <nuxy-section-header
                      label=${c.categoryLabel(group.category)}
                    ></nuxy-section-header>
                    ${group.entries.map((e) => {
                      const i = index++
                      return html`<nuxy-list-item
                        ?active=${i === activeIndex}
                        @click=${() => c.setActiveIndex(i)}
                      >
                        <nuxy-list-item-body>
                          <nuxy-list-item-text>${e.label}</nuxy-list-item-text>
                        </nuxy-list-item-body>
                        ${e.deprecated
                          ? html`<nuxy-list-item-meta
                              ><nuxy-text size="xs" variant="danger"
                                >${t('list.deprecated')}</nuxy-text
                              ></nuxy-list-item-meta
                            >`
                          : nothing}
                      </nuxy-list-item>`
                    })}
                  `
                )}
              </nuxy-list>`
            : html`<nuxy-empty-state
                title=${t('list.emptyTitle')}
                message=${t('list.emptyMessage')}
              ></nuxy-empty-state>`}
        </div>
        <div slot="right" class="ui-gallery__pane">
          ${active
            ? html`<div class="ui-gallery__demo">
                <nuxy-heading level="3">${active.label}</nuxy-heading>
                <code class="ui-gallery__tag">&lt;${active.tag}&gt;</code>
                ${active.deprecated
                  ? html`<nuxy-alert variant="warning">${t('detail.deprecated')}</nuxy-alert>`
                  : nothing}
                ${renderDemo(active.id, t)}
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
