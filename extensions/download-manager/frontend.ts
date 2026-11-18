import {
  LitElement,
  html,
  css,
  nothing,
  customElement,
  property,
  ref,
  type TemplateResult,
} from '@nuxyorg/core'
import type { DeeplinkSource, NuxyToolElement } from '@nuxyorg/core'
import type { TranslateFn } from '@nuxyorg/extension-sdk'
import { DownloadManagerController } from './controller.ts'
import { formatBytes, formatSpeed } from './utils/format.ts'
import { groupDownloadsByDate } from './utils/group-by-date.ts'
import { groupSegments } from './utils/linked.ts'
import type { DownloadItem, DownloadStatus } from './types.ts'

const TAG = 'nuxy-tool-download-manager'

@customElement(TAG)
export class NuxyToolDownloadManagerElement extends LitElement implements NuxyToolElement {
  static styles = css`
    :host {
      display: flex;
      flex-direction: column;
      flex: 1;
      min-height: 0;
      overflow: hidden;
    }

    .nuxy-dm-checkbox {
      padding-right: var(--space-2);
      flex-shrink: 0;
    }

    .nuxy-dm-thumbnail {
      width: 40px;
      height: 40px;
      border-radius: var(--radius-md);
      object-fit: cover;
      flex-shrink: 0;
    }

    .nuxy-dm-part {
      padding-left: var(--space-6);
    }

    .nuxy-dm-progress {
      margin-top: var(--space-1);
    }
  `

  @property({ type: String })
  declare committedQuery: string
  @property({ type: String })
  declare extensionId: string
  /** Origin of the deeplink behind `committedQuery` (set by the tool host). */
  @property({ attribute: false })
  declare deeplinkSource: DeeplinkSource | null

  private controller: DownloadManagerController | null = null
  private _query = ''
  private _deeplinkApplied = false
  /** Rendered `<span class="nuxy-dm-footer-status">`, handed to the shell footer portal. */
  private footerStatusEl: HTMLElement | null = null
  /** Element last given to `setFooterPortal` (null = none), to skip redundant calls. */
  private footerPortalEl: HTMLElement | null = null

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
    // The footer status follows each render (see updated()).
    this.controller = new DownloadManagerController(() => this.requestUpdate())
    this.controller.connect()
    if (this._query) this.controller.setQuery(this._query)
    if (this.committedQuery) this.applyDeeplink(this.committedQuery)
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    this.controller?.disconnect()
    this.controller = null
    this.footerPortalEl = null
    window.core?.shell?.setFooterPortal(null)
  }

  private onFooterStatusRef = (el: Element | undefined): void => {
    this.footerStatusEl = (el as HTMLElement | undefined) ?? null
  }

  private currentFooterText(): string {
    if (!this.controller) return ''
    const { multiSelectMode, checkedIds } = this.controller.state
    return this.footerStatusText(this.controller.t.t, multiSelectMode, checkedIds.size)
  }

  /** Shows the rendered status span in the shell footer while it has text. */
  private syncFooterStatus(): void {
    const next = this.currentFooterText() && this.footerStatusEl ? this.footerStatusEl : null
    if (next === this.footerPortalEl) return
    this.footerPortalEl = next
    window.core?.shell?.setFooterPortal(next)
  }

  private renderFooterStatus(): TemplateResult {
    return html`<span class="nuxy-dm-footer-status" ${ref(this.onFooterStatusRef)}
      >${this.currentFooterText()}</span
    >`
  }

  private footerStatusText(t: TranslateFn, multiSelectMode: boolean, count: number): string {
    if (!multiSelectMode || count === 0) return ''
    return t('item.selectedCount').replace('{count}', String(count))
  }

  /**
   * Deeplink round-trip: `nuxy://download-manager/add?url=...` arrives as
   * `committedQuery = "add?url=..."`. Retries on every update cycle until
   * `applyDeeplinkPath` reports success, mirroring SettingsController's
   * approach — `applyDeeplinkPath` is itself idempotent for the same path.
   */
  protected updated(): void {
    this.syncFooterStatus()
    if (this.committedQuery && this.controller && !this._deeplinkApplied) {
      this.applyDeeplink(this.committedQuery)
    }
  }

  private applyDeeplink(path: string): void {
    void this.controller?.applyDeeplinkPath(path, this.deeplinkSource).then((applied) => {
      if (applied) this._deeplinkApplied = true
    })
  }

  private wrapperStyle(): string {
    return [
      'display:flex',
      'flex-direction:column',
      'flex:1',
      'min-height:0',
      'overflow:hidden',
    ].join(';')
  }

  private panelStyle(): string {
    return [
      'display:flex',
      'flex-direction:column',
      'flex:1',
      'min-height:0',
      'overflow:auto',
    ].join(';')
  }

  render(): TemplateResult | typeof nothing {
    if (!this.controller) return nothing
    const t = this.controller.t.t
    const { items, query, selectedIndex, multiSelectMode, checkedIds } = this.controller.state
    const filteredItems = this.controller.filteredItems

    const pending = this.renderPending(t)

    if (filteredItems.length === 0) {
      return html`
        <div style=${this.panelStyle()}>
          ${pending}
          <nuxy-empty-state
            message=${query && items.length > 0 ? t('empty.noMatching') : t('empty.message')}
            hint=${query && items.length > 0 ? '' : t('empty.hint')}
          ></nuxy-empty-state>
        </div>
        ${this.renderFooterStatus()}
      `
    }

    const groups = groupDownloadsByDate(filteredItems, t)
    let index = 0

    return html`
      <div style=${this.wrapperStyle()}>
        <div style=${this.panelStyle()}>
          ${pending}
          <nuxy-list active-index=${selectedIndex}>
            ${groups.map(
              (group) => html`
                <nuxy-section-header label=${group.label}></nuxy-section-header>
                ${group.items.map((item) => {
                  const i = index++
                  return this.renderItem(
                    item,
                    i,
                    i === selectedIndex,
                    t,
                    multiSelectMode,
                    checkedIds
                  )
                })}
              `
            )}
          </nuxy-list>
        </div>
      </div>
      ${this.renderFooterStatus()}
    `
  }

  /** Downloads opened by a deeplink, waiting for confirmation; Enter / Delete come from the footer actions. */
  private renderPending(t: TranslateFn): TemplateResult | typeof nothing {
    const pending = this.controller?.state.pending ?? []
    if (pending.length === 0) return nothing
    return html`
      <nuxy-alert variant="warning">
        <nuxy-text size="sm" bold
          >${t('pending.title', { count: pending.length }, pending.length)}</nuxy-text
        >
        ${pending.map(
          (entry) =>
            html`<nuxy-text size="xs" mono
              >${entry.fileName ? `${entry.fileName} — ${entry.url}` : entry.url}</nuxy-text
            >`
        )}
        <nuxy-text size="xs" variant="muted">${t('pending.hint')}</nuxy-text>
      </nuxy-alert>
    `
  }

  private statusLabel(status: DownloadStatus, t: TranslateFn): string {
    return t(`status.${status}`)
  }

  private renderItem(
    item: DownloadItem,
    index: number,
    active: boolean,
    t: TranslateFn,
    multiSelectMode: boolean,
    checkedIds: Set<string>
  ): TemplateResult {
    const isPart = item.group?.role === 'part'
    const allItems = this.controller?.state.items ?? []
    // A linked download's output: one progress section per part.
    const segments = item.group?.role === 'output' ? groupSegments(allItems, item.group.id) : []
    const partsDone = segments.filter((s) => s.max !== null && s.value >= s.max).length
    const partsText = segments.length
      ? t('item.parts', { done: partsDone, count: segments.length }, segments.length)
      : null
    const meta =
      item.phase === 'merging' && item.status === 'downloading'
        ? [t('status.merging'), partsText].filter(Boolean).join(' · ')
        : item.status === 'downloading'
          ? `${this.statusLabel(item.status, t)} — ${[partsText, formatBytes(item.bytesDownloaded)]
              .filter(Boolean)
              .join(' · ')} (${formatSpeed(item.speedBps)})`
          : item.status === 'failed' && item.error
            ? `${this.statusLabel(item.status, t)} — ${item.error}`
            : this.statusLabel(item.status, t)

    const showProgressBar = item.status === 'downloading' && item.phase !== 'merging'
    const knownSize = showProgressBar && item.totalBytes !== null

    return html`
      <nuxy-list-item
        class=${isPart ? 'nuxy-dm-part' : ''}
        ?active=${active}
        @click=${() => {
          if (multiSelectMode) this.controller?.toggleCheck(item.id)
          else this.controller?.setSelectedIndex(index)
        }}
      >
        ${multiSelectMode
          ? html`
              <nuxy-checkbox
                class="nuxy-dm-checkbox"
                ?checked=${checkedIds.has(item.id)}
                aria-label=${item.fileName}
                @nuxy-checkbox-change=${() => this.controller?.toggleCheck(item.id)}
                @click=${(e: Event) => e.stopPropagation()}
              ></nuxy-checkbox>
            `
          : nothing}
        ${item.thumbnail && !isPart
          ? html`<img
              class="nuxy-dm-thumbnail"
              src=${item.thumbnail}
              alt=""
              referrerpolicy="no-referrer"
              loading="lazy"
            />`
          : nothing}
        <nuxy-list-item-body>
          <nuxy-list-item-text ?active=${active}
            >${isPart && item.group?.label ? item.group.label : item.fileName}</nuxy-list-item-text
          >
          <nuxy-list-item-meta>${meta}</nuxy-list-item-meta>
          ${showProgressBar && segments.length > 1
            ? html`
                <nuxy-progress-bar
                  class="nuxy-dm-progress"
                  segments=${JSON.stringify(segments)}
                  size="sm"
                ></nuxy-progress-bar>
              `
            : showProgressBar
              ? html`
                  <nuxy-progress-bar
                    class="nuxy-dm-progress"
                    value=${knownSize ? item.bytesDownloaded : nothing}
                    max=${knownSize ? (item.totalBytes ?? 100) : 100}
                    size="sm"
                  ></nuxy-progress-bar>
                `
              : nothing}
        </nuxy-list-item-body>
      </nuxy-list-item>
    `
  }
}
