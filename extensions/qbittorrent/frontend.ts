import {
  LitElement,
  html,
  css,
  nothing,
  customElement,
  property,
  type TemplateResult,
} from '@nuxyorg/core'
import type { DeeplinkSource, NuxyToolElement } from '@nuxyorg/core'
import type { TranslateFn } from '@nuxyorg/extension-sdk'
import { confirmPanelStyles, renderConfirmPanel } from '../shared/confirm-panel.ts'
import { DeeplinkTracker } from '../shared/deeplink-tracker.ts'
import { QbittorrentController, isPausedState, type LimitEditorState } from './controller.ts'
import { formatBytes, formatEta, formatProgress, formatSpeed } from './utils/format.ts'
import { isCompletedTorrent, resolveDisplayState } from './utils/state-label.ts'
import { formatItemMeta } from './utils/format-meta.ts'
import { connectionErrorView } from './utils/connection-error.ts'
import { summarizeTorrentLink } from './utils/summarize-torrent-link.ts'
import { RATE_PRESETS, formatRateLimit } from './utils/rate-limit.ts'
import type { TorrentItem, TorrentPendingAction } from './types.ts'

const TAG = 'nuxy-tool-qbittorrent'

@customElement(TAG)
export class NuxyToolQbittorrentElement extends LitElement implements NuxyToolElement {
  static styles = [
    confirmPanelStyles,
    css`
      :host {
        display: flex;
        flex-direction: column;
        flex: 1;
        min-height: 0;
        overflow: hidden;
      }

      .nuxy-qbit-panel {
        display: flex;
        flex-direction: column;
        flex: 1;
        min-height: 0;
        overflow: auto;
      }

      .nuxy-qbit-panel--centered {
        justify-content: center;
        align-items: center;
      }

      .nuxy-qbit-progress {
        margin-top: var(--space-1);
      }

      .nuxy-qbit-limit {
        display: flex;
        flex-direction: column;
        gap: var(--space-3);
        width: 100%;
        max-width: 420px;
        padding: var(--space-5);
        box-sizing: border-box;
        text-align: center;
      }

      .nuxy-qbit-limit nuxy-list {
        text-align: start;
      }

      .nuxy-qbit-notices {
        display: flex;
        flex-direction: column;
        gap: var(--space-2);
        width: 100%;
        max-width: 420px;
        padding: 0 var(--space-5);
        box-sizing: border-box;
      }
    `,
  ]

  @property({ type: String })
  declare committedQuery: string
  @property({ type: String })
  declare extensionId: string
  /** Origin of the deeplink behind `committedQuery` (set by the tool host). */
  @property({ attribute: false })
  declare deeplinkSource: DeeplinkSource | null

  private controller: QbittorrentController | null = null
  private _query = ''
  /** Hands each forwarded deeplink path to the controller once (see shared/deeplink-tracker.ts). */
  private readonly _deeplink = new DeeplinkTracker(() =>
    this.controller
      ? {
          apply: (path) => this.controller!.applyDeeplinkPath(path, this.deeplinkSource),
          forget: () => this.controller?.forgetAppliedDeeplink(),
        }
      : null
  )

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
    this.controller = new QbittorrentController(() => this.requestUpdate())
    this.controller.connect()
    if (this._query) this.controller.setQuery(this._query)
    this._deeplink.sync(this.committedQuery)
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    this.controller?.disconnect()
    this.controller = null
    this._deeplink.reset()
  }

  /** `nuxy://qbittorrent/add?url=…` arrives as `committedQuery`. */
  protected updated(): void {
    this._deeplink.sync(this.committedQuery)
  }

  render(): TemplateResult | typeof nothing {
    if (!this.controller) return nothing
    const t = this.controller.t.t
    const { error, query, loading, connectionState, actionError, torrents, pendingTargets } =
      this.controller.state
    const notices = this.renderSideNotices(t)

    // External magnet / deeplink waiting for Enter or Delete — full-screen confirm,
    // not a yellow banner over the torrent list.
    if (pendingTargets.length > 0) {
      return html`<div class="nuxy-qbit-panel nuxy-qbit-panel--centered">
        ${notices} ${this.renderPendingConfirm(t, pendingTargets)}
      </div>`
    }

    if (this.controller.isLimitEditor) {
      return html`<div class="nuxy-qbit-panel nuxy-qbit-panel--centered">
        ${this.renderLimitEditor(t, this.controller.state.limitEditor!)}
      </div>`
    }

    if (this.controller.isAddMode) {
      return html`<div class="nuxy-qbit-panel nuxy-qbit-panel--centered">
        ${notices} ${this.renderAddPanel(t)}
      </div>`
    }

    if (loading && torrents.length === 0) {
      return html`
        <div class="nuxy-qbit-panel nuxy-qbit-panel--centered">
          ${notices}
          <nuxy-empty-state
            message=${t('loading.message')}
            hint=${t('loading.hint')}
          ></nuxy-empty-state>
        </div>
      `
    }

    if (error) {
      const view = connectionErrorView(connectionState, error, t)
      return html`<div class="nuxy-qbit-panel nuxy-qbit-panel--centered">
        ${notices}
        <nuxy-alert variant="error">${view.message}</nuxy-alert>
        <nuxy-text size="xs" variant="muted">${view.hint}</nuxy-text>
        ${view.detail
          ? html`<nuxy-text size="xs" variant="muted">${view.detail}</nuxy-text>`
          : nothing}
      </div>`
    }

    const items = this.controller.filteredTorrents
    if (items.length === 0) {
      const hasAny = torrents.length > 0
      return html`
        <div class="nuxy-qbit-panel nuxy-qbit-panel--centered">
          ${notices}
          <nuxy-empty-state
            message=${query && hasAny ? t('empty.noMatching') : t('empty.message')}
            hint=${query && hasAny ? '' : t('empty.hint')}
          ></nuxy-empty-state>
        </div>
      `
    }

    const { selectedIndex, copiedHash, copiedKind } = this.controller.state

    return html`
      <div class="nuxy-qbit-panel">
        ${notices}
        ${actionError ? html`<nuxy-alert variant="error">${actionError}</nuxy-alert>` : nothing}
        <nuxy-list active-index=${selectedIndex}>
          ${items.map((item, idx) =>
            this.renderItem(
              item,
              idx,
              idx === selectedIndex,
              copiedHash === item.hash ? copiedKind : null,
              t
            )
          )}
        </nuxy-list>
      </div>
    `
  }

  /** Skipped lines and add failures only — pending confirm has its own panel. */
  private renderSideNotices(t: TranslateFn): TemplateResult | typeof nothing {
    const { skippedTargets, addError, addNotice, pendingTargets, limitNotice } =
      this.controller!.state
    // While confirming, keep errors/skips out of the way of the main question.
    if (pendingTargets.length > 0) return nothing
    const count = skippedTargets.length
    if (count === 0 && !addError && !addNotice && !limitNotice) return nothing
    return html`
      <div class="nuxy-qbit-notices">
        ${count > 0
          ? html`<nuxy-alert variant="info">${t('add.skipped', { count }, count)}</nuxy-alert>`
          : nothing}
        ${addNotice ? html`<nuxy-alert variant="info">${t(addNotice)}</nuxy-alert>` : nothing}
        ${limitNotice
          ? html`<nuxy-alert variant="success">${t(limitNotice)}</nuxy-alert>`
          : nothing}
        ${addError ? html`<nuxy-alert variant="error">${addError}</nuxy-alert>` : nothing}
      </div>
    `
  }

  /** `L` / `Ctrl+L`: download + upload rows, each with a preset list; the omnibar takes a typed value. */
  private renderLimitEditor(t: TranslateFn, editor: LimitEditorState): TemplateResult {
    const unlimited = t('limit.unlimited')
    const options = JSON.stringify(
      RATE_PRESETS.map((bps) => ({ value: String(bps), label: formatRateLimit(bps, unlimited) }))
    )
    const rows: { field: 0 | 1; icon: string; label: string; value: number }[] = [
      { field: 0, icon: '↓', label: t('limit.download'), value: editor.dl },
      { field: 1, icon: '↑', label: t('limit.upload'), value: editor.up },
    ]
    const isTorrent = editor.target.kind === 'torrent'

    return html`
      <div class="nuxy-qbit-limit">
        <nuxy-text size="sm" bold
          >${isTorrent ? t('limit.title') : t('limit.globalTitle')}</nuxy-text
        >
        ${editor.target.kind === 'torrent'
          ? html`<nuxy-text size="xs" variant="muted">${editor.target.name}</nuxy-text>`
          : nothing}
        <nuxy-list active-index=${editor.field}>
          ${rows.map(({ field, icon, label, value }) => {
            const focused = editor.field === field
            return html`
              <nuxy-list-item
                ?active=${focused}
                @click=${() => this.controller?.setLimitField(field)}
              >
                <nuxy-list-item-body>
                  <nuxy-list-item-text ?active=${focused}>${icon} ${label}</nuxy-list-item-text>
                </nuxy-list-item-body>
                <nuxy-list-item-actions>
                  <nuxy-select-box
                    options=${options}
                    value=${String(value)}
                    placeholder=${formatRateLimit(value, unlimited)}
                    ?open=${focused && editor.presetOpen}
                    focused-index=${editor.presetIndex}
                    @nuxy-select-box-select=${(e: CustomEvent<{ value: string }>) =>
                      this.controller?.chooseLimit(field, Number(e.detail.value))}
                    @nuxy-select-box-open-request=${() => {
                      this.controller?.setLimitField(field)
                      this.controller?.toggleLimitPresets()
                    }}
                    @nuxy-select-box-close-request=${() => {
                      if (this.controller?.state.limitEditor?.presetOpen) {
                        this.controller.toggleLimitPresets()
                      }
                    }}
                  ></nuxy-select-box>
                </nuxy-list-item-actions>
              </nuxy-list-item>
            `
          })}
        </nuxy-list>
        ${editor.altMode
          ? html`<nuxy-alert variant="info">${t('limit.altModeNote')}</nuxy-alert>`
          : nothing}
        ${editor.inputError
          ? html`<nuxy-alert variant="error">${t('limit.invalid')}</nuxy-alert>`
          : nothing}
        ${editor.error ? html`<nuxy-alert variant="error">${editor.error}</nuxy-alert>` : nothing}
        ${editor.saving
          ? html`<nuxy-shimmer-text size="xs" text=${t('limit.saving')}></nuxy-shimmer-text>`
          : html`<nuxy-text size="xs" variant="muted">${t('limit.hint')}</nuxy-text>`}
      </div>
    `
  }

  private runChoice(index: 0 | 1): void {
    this.controller?.setConfirmChoice(index)
    void this.controller?.activateConfirmChoice()
  }

  private renderPendingConfirm(t: TranslateFn, targets: string[]): TemplateResult {
    const count = targets.length
    const { confirmChoice } = this.controller!.state
    return renderConfirmPanel({
      icon: 'download',
      title: t('deeplinkPending.title', { count }, count),
      items: targets.map((url) => summarizeTorrentLink(url)),
      primaryLabel: t('actions.confirmPending', { count }, count),
      secondaryLabel: t('actions.discardPending'),
      focusedIndex: confirmChoice,
      hint: t('deeplinkPending.hint'),
      onPrimary: () => this.runChoice(0),
      onSecondary: () => this.runChoice(1),
    })
  }

  private renderAddPanel(t: TranslateFn): TemplateResult {
    const { query, adding, addError, confirmChoice } = this.controller!.state
    return renderConfirmPanel({
      icon: 'download',
      title: t('add.prompt'),
      items: [summarizeTorrentLink(query)],
      primaryLabel: t('actions.addTorrent'),
      secondaryLabel: t('actions.discardPending'),
      focusedIndex: confirmChoice,
      disabled: adding,
      error: addError,
      status: adding ? t('add.adding') : null,
      onPrimary: () => this.runChoice(0),
      onSecondary: () => this.runChoice(1),
    })
  }

  private statusLabel(item: TorrentItem, t: (key: string) => string): string {
    const key = `state.${resolveDisplayState(item)}`
    const translated = t(key)
    return translated === key ? item.state : translated
  }

  private pendingLabel(action: TorrentPendingAction, t: (key: string) => string): string {
    const key = `pending.${action}`
    const translated = t(key)
    return translated === key ? action : translated
  }

  private renderItem(
    item: TorrentItem,
    index: number,
    active: boolean,
    copiedKind: 'magnet' | 'savePath' | null,
    t: (key: string) => string
  ): TemplateResult {
    const pending = this.controller?.getPendingAction(item.hash) ?? null
    if (pending) {
      return html`
        <nuxy-list-item ?active=${active} @click=${() => this.controller?.setSelectedIndex(index)}>
          <nuxy-list-item-body>
            <nuxy-list-item-text ?active=${active}>${item.name}</nuxy-list-item-text>
            <nuxy-list-item-meta>
              <nuxy-shimmer-text
                size="xs"
                text=${this.pendingLabel(pending, t)}
              ></nuxy-shimmer-text>
            </nuxy-list-item-meta>
            <nuxy-progress-bar class="nuxy-qbit-progress" max="100" size="sm"></nuxy-progress-bar>
          </nuxy-list-item-body>
        </nuxy-list-item>
      `
    }

    const paused = isPausedState(item.state) || isCompletedTorrent(item)
    const statusLine = paused
      ? `${this.statusLabel(item, t)} — ${formatProgress(item.progress)} of ${formatBytes(item.size)}`
      : `${this.statusLabel(item, t)} — ${formatProgress(item.progress)} · ${formatSpeed(item.dlspeed)} ↓ ${formatSpeed(item.upspeed)} ↑ · ${formatEta(item.eta)}`
    const meta = formatItemMeta(item, statusLine)

    return html`
      <nuxy-list-item ?active=${active} @click=${() => this.controller?.setSelectedIndex(index)}>
        <nuxy-list-item-body>
          <nuxy-list-item-text ?active=${active} variant=${copiedKind ? 'success' : 'default'}>
            ${copiedKind === 'magnet'
              ? t('item.copiedMagnet')
              : copiedKind === 'savePath'
                ? t('item.copiedSavePath')
                : item.name}
          </nuxy-list-item-text>
          <nuxy-list-item-meta>${meta}</nuxy-list-item-meta>
          <nuxy-progress-bar
            class="nuxy-qbit-progress"
            value=${item.progress * 100}
            max="100"
            size="sm"
          ></nuxy-progress-bar>
        </nuxy-list-item-body>
      </nuxy-list-item>
    `
  }
}
