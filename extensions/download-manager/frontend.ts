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
import { detailRows, progressPercent, progressText, showsProgressBar } from './utils/details.ts'
import { groupDownloadsByDate } from './utils/group-by-date.ts'
import { groupSegments } from './utils/linked.ts'
import { formRows, partChoices, type AddDraft, type FormRow } from './utils/add-form.ts'
import { formatDuration, type LinkKind } from './utils/link-probe.ts'
import { linkDetailRows, linkKindLabel } from './utils/link-details.ts'
import type { DownloadItem, DownloadStatus } from './types.ts'

const TAG = 'nuxy-tool-download-manager'

interface NuxyInputElement extends HTMLElement {
  nativeInput: HTMLInputElement | null
}

const ICON_BY_EXT: Record<string, string> = {
  mp4: 'video',
  mkv: 'video',
  webm: 'video',
  mov: 'video',
  avi: 'video',
  mp3: 'music',
  flac: 'music',
  ogg: 'music',
  opus: 'music',
  m4a: 'music',
  wav: 'music',
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  gif: 'image',
  webp: 'image',
  svg: 'image',
  zip: 'archive',
  rar: 'archive',
  '7z': 'archive',
  tar: 'archive',
  gz: 'archive',
  xz: 'archive',
  iso: 'archive',
}

/** The name the backend derives from the url when no `@name` is given. */
function defaultFileName(url: string): string {
  try {
    const last = new URL(url).pathname.split('/').filter(Boolean).pop()
    return last?.trim() ? last : 'download'
  } catch {
    return 'download'
  }
}

const KIND_ICONS: Record<LinkKind, string> = {
  video: 'video',
  audio: 'music',
  image: 'image',
  page: 'globe',
  archive: 'archive',
  document: 'file',
  file: 'file',
}

/** Byte counts in a note read as sizes ("2.4 GB"), not raw numbers. */
function formatNoteParams(
  params: Record<string, string | number> | undefined
): Record<string, string | number> | undefined {
  if (!params) return undefined
  const out: Record<string, string | number> = { ...params }
  for (const key of ['need', 'free'] as const) {
    if (typeof out[key] === 'number') out[key] = formatBytes(out[key])
  }
  return out
}

/** Placeholder icon for a file without a thumbnail, by extension. */
function fileIcon(fileName: string): string {
  const ext = fileName.split('.').pop()?.toLowerCase() ?? ''
  return ICON_BY_EXT[ext] ?? 'file'
}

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

    /* Preview on top takes the free height; header and properties keep their size. */
    .nuxy-dm-details {
      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      gap: var(--space-4);
      flex: 1;
      min-height: 0;
      min-width: 0;
      padding-block: var(--space-2);
      overflow: hidden;
    }

    .nuxy-dm-details-preview {
      flex: 1 1 auto;
      min-height: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      margin-inline: var(--space-4);
      border-radius: var(--radius-lg);
      background: var(--surface-overlay);
      overflow: hidden;
    }

    .nuxy-dm-details-preview img,
    .nuxy-dm-details-preview video {
      max-width: 100%;
      max-height: 100%;
      object-fit: contain;
      display: block;
    }

    /* No thumbnail: no preview area, the file icon sits in the header. */
    .nuxy-dm-details-spacer {
      flex: 1 1 auto;
    }

    .nuxy-dm-details-header {
      flex-shrink: 0;
      display: flex;
      flex-direction: column;
      gap: var(--space-3);
      padding-inline: var(--space-4);
      min-width: 0;
    }

    .nuxy-dm-details-title {
      display: flex;
      align-items: center;
      gap: var(--space-3);
      min-width: 0;
    }

    .nuxy-dm-details-title-text {
      display: flex;
      flex-direction: column;
      gap: var(--space-1);
      min-width: 0;
    }

    .nuxy-dm-details-name {
      color: var(--text-primary);
      font-size: var(--font-lg);
      font-weight: var(--font-semibold);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .nuxy-dm-details-status {
      color: var(--text-muted);
      font-size: var(--font-xs);
    }

    .nuxy-dm-add-header {
      display: flex;
      flex-direction: column;
      gap: var(--space-1);
      padding: var(--space-3) var(--space-4) var(--space-2);
      min-width: 0;
    }

    .nuxy-dm-add-url {
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .nuxy-dm-link-preview {
      position: relative;
    }

    .nuxy-dm-link-duration {
      position: absolute;
      right: var(--space-2);
      bottom: var(--space-2);
      padding: 2px var(--space-2);
      border-radius: var(--radius-sm);
      background: rgba(0, 0, 0, 0.72);
      color: #fff;
      font-size: var(--font-xs);
      font-variant-numeric: tabular-nums;
    }

    .nuxy-dm-link-skeleton {
      width: 100%;
      height: 100%;
    }

    /* Steppers and inputs share one column width, so the right edge lines up. */
    .nuxy-dm-add-input,
    .nuxy-dm-add-stepper {
      width: 220px;
      box-sizing: border-box;
    }

    .nuxy-dm-details-props {
      flex-shrink: 0;
      max-height: 50%;
      overflow-y: auto;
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
    this.syncFieldFocus()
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
      'min-width:0',
      'overflow-x:hidden',
      'overflow-y:auto',
    ].join(';')
  }

  render(): TemplateResult | typeof nothing {
    if (!this.controller) return nothing
    const t = this.controller.t.t
    const { items, query, selectedIndex, multiSelectMode, checkedIds } = this.controller.state
    const filteredItems = this.controller.filteredItems

    const pending = this.renderPending(t)

    const draft = this.controller.draft
    if (draft) {
      return html`
        <div style=${this.wrapperStyle()}>
          ${pending}
          <nuxy-two-panel min-scale="1/3" default-position="3/5">
            <div slot="left" style=${this.panelStyle()}>${this.renderAddForm(draft, t)}</div>
            <div slot="right" style=${this.panelStyle()}>${this.renderLinkDetails(draft, t)}</div>
          </nuxy-two-panel>
        </div>
        ${this.renderFooterStatus()}
      `
    }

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
        ${pending}
        <nuxy-two-panel min-scale="1/4" default-position="1/2">
          <div slot="left" style=${this.panelStyle()}>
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
          <div slot="right" style=${this.panelStyle()}>
            ${this.renderDetails(this.controller?.detailsItem ?? null, t)}
          </div>
        </nuxy-two-panel>
      </div>
      ${this.renderFooterStatus()}
    `
  }

  /** Native inputs of the folder and file name rows. */
  private fieldInputs: Partial<Record<'dir' | 'name', HTMLInputElement | null>> = {}
  /** Row whose input was last focused for editing (focus once per edit). */
  private focusedEdit: 'dir' | 'name' | null = null

  private fieldRef(row: 'dir' | 'name') {
    return (el: Element | undefined): void => {
      const input = (el as NuxyInputElement | undefined)?.nativeInput ?? null
      this.fieldInputs[row] = input
      if (!input) return
      input.onkeydown = (e: KeyboardEvent) => {
        if (e.key === 'Enter') {
          // Ctrl+Enter also reaches the shell, which then starts the download.
          this.controller?.commitField(row, input.value)
          input.blur()
        } else if (e.key === 'Escape') {
          e.stopPropagation()
          this.controller?.cancelEdit()
          input.blur()
        }
      }
      input.onblur = () => {
        if (this.controller?.state.editingRow === row) this.controller.commitField(row, input.value)
      }
    }
  }

  /** Puts the caret in the row being edited, with its text selected. */
  private syncFieldFocus(): void {
    const row = this.controller?.state.editingRow ?? null
    if (row === this.focusedEdit) return
    this.focusedEdit = row
    if (row === null) return
    const input = this.fieldInputs[row]
    if (!input) return
    input.focus()
    input.select()
  }

  /** Asks how and where to download the link in the search bar; ↑↓ picks a row, ←→ changes it. */
  private renderAddForm(draft: AddDraft, t: TranslateFn): TemplateResult {
    const defaults = this.controller?.state.addDefaults
    const active = this.controller?.activeFormRow ?? null
    const editing = this.controller?.state.editingRow ?? null
    const rows = formRows(draft)
    const lastStep = this.controller?.state.lastStep ?? null
    /** The way `row`'s stepper slides: the key or chevron that changed it. */
    const direction = (row: FormRow): 1 | -1 | null =>
      lastStep?.row === row ? lastStep.direction : null
    const control = (row: FormRow): TemplateResult => {
      switch (row) {
        case 'via':
          return html`<nuxy-option-stepper
            class="nuxy-dm-add-stepper"
            ?active=${row === active}
            .direction=${direction(row)}
            value=${draft.engine}
            options=${JSON.stringify(
              (defaults?.aria2 ? (['aria2', 'curl'] as const) : (['curl'] as const)).map((v) => ({
                value: v,
                label: v === 'aria2' ? t('add.viaAria2') : t('add.viaCurl'),
              }))
            )}
            @nuxy-option-stepper-change=${(e: CustomEvent<{ direction: 1 | -1 }>) =>
              this.controller?.stepRow('via', e.detail.direction)}
          ></nuxy-option-stepper>`
        case 'parts':
          return html`<nuxy-option-stepper
            class="nuxy-dm-add-stepper"
            ?active=${row === active}
            .direction=${direction(row)}
            value=${String(draft.connections)}
            options=${JSON.stringify(
              partChoices(draft.connections).map((n) => ({
                value: String(n),
                label: t('add.partsValue', { count: n }),
              }))
            )}
            @nuxy-option-stepper-change=${(e: CustomEvent<{ direction: 1 | -1 }>) =>
              this.controller?.stepRow('parts', e.detail.direction)}
          ></nuxy-option-stepper>`
        case 'dir': {
          // Folder choices on ←→, any path typed after Enter.
          const folders = defaults?.folders.includes(draft.dir)
            ? defaults.folders
            : [draft.dir, ...(defaults?.folders ?? [])]
          return html`<nuxy-option-stepper
            class="nuxy-dm-add-stepper"
            editable
            ?editing=${editing === 'dir'}
            ?active=${row === active}
            .direction=${direction(row)}
            value=${draft.dir}
            options=${JSON.stringify(folders.map((f) => ({ value: f, label: f })))}
            @nuxy-option-stepper-change=${(e: CustomEvent<{ direction: 1 | -1 }>) =>
              this.controller?.stepRow('dir', e.detail.direction)}
            @nuxy-option-stepper-commit=${(e: CustomEvent<{ value: string }>) =>
              this.controller?.commitField('dir', e.detail.value)}
            @nuxy-option-stepper-cancel=${() => this.controller?.cancelEdit()}
          ></nuxy-option-stepper>`
        }
        case 'name':
          return html`<nuxy-input
            class="nuxy-dm-add-input"
            type="text"
            .value=${draft.fileName ?? ''}
            placeholder=${this.controller?.suggestedFileName ?? defaultFileName(draft.url)}
            ?readonly=${editing !== row}
            tabindex="-1"
            ${ref(this.fieldRef('name'))}
          ></nuxy-input>`
      }
    }
    return html`
      <div class="nuxy-dm-add-header">
        <nuxy-text size="sm" bold>${t('add.title')}</nuxy-text>
        <nuxy-text class="nuxy-dm-add-url" size="xs" mono variant="muted">${draft.url}</nuxy-text>
      </div>
      <nuxy-list active-index=${active ? rows.indexOf(active) : -1}>
        ${rows.map(
          (row) => html`
            <nuxy-list-item
              ?active=${row === active}
              @click=${() => this.controller?.selectFormRow(rows.indexOf(row))}
            >
              <nuxy-list-item-body>
                <nuxy-list-item-text ?active=${row === active}
                  >${t(`add.${row}`)}</nuxy-list-item-text
                >
                ${row === 'via' && defaults && !defaults.aria2
                  ? html`<nuxy-list-item-meta>${t('add.noAria2')}</nuxy-list-item-meta>`
                  : nothing}
              </nuxy-list-item-body>
              <nuxy-list-item-actions>${control(row)}</nuxy-list-item-actions>
            </nuxy-list-item>
          `
        )}
      </nuxy-list>
    `
  }

  /**
   * What the link holds, probed before the download: a thumbnail (videos, pictures,
   * audio covers), the name it will get, its kind, the notes about it and its facts.
   */
  private renderLinkDetails(draft: AddDraft, t: TranslateFn): TemplateResult | typeof nothing {
    const controller = this.controller
    if (!controller) return nothing
    const probe = controller.state.linkProbe
    const media = controller.state.linkMedia
    const info = controller.linkInfo
    const preview = media?.preview ?? null
    const name = draft.fileName ?? controller.suggestedFileName ?? defaultFileName(draft.url)
    const thumbnail =
      preview?.thumbnail && !this.failedMedia.has(preview.thumbnail) ? preview.thumbnail : null
    const duration =
      info?.kind !== 'image' && preview?.media?.durationSec
        ? formatDuration(preview.media.durationSec)
        : null
    const locale = controller.t.locale || undefined
    const formatDate = (iso: string): string =>
      new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
        new Date(iso)
      )
    const space = controller.state.freeSpace
    const status =
      probe?.status === 'loading'
        ? html`<nuxy-shimmer-text size="xs" text=${t('link.checking')}></nuxy-shimmer-text>`
        : html`<span class="nuxy-dm-details-status"
            >${info ? linkKindLabel(info, t) : t('link.failed')}</span
          >`
    const previewArea =
      media?.status === 'loading'
        ? html`<div class="nuxy-dm-details-preview">
            <nuxy-skeleton class="nuxy-dm-link-skeleton"></nuxy-skeleton>
          </div>`
        : thumbnail
          ? html`<div class="nuxy-dm-details-preview nuxy-dm-link-preview">
              <img src=${thumbnail} alt="" @error=${() => this.markFailed(thumbnail)} />${duration
                ? html`<span class="nuxy-dm-link-duration">${duration}</span>`
                : nothing}
            </div>`
          : html`<div class="nuxy-dm-details-spacer"></div>`
    return html`
      <div class="nuxy-dm-details">
        ${previewArea}
        <div class="nuxy-dm-details-header">
          <div class="nuxy-dm-details-title">
            ${thumbnail || media?.status === 'loading'
              ? nothing
              : html`<nuxy-item-leading size="md">
                  <nuxy-icon name=${info ? KIND_ICONS[info.kind] : 'link'}></nuxy-icon>
                </nuxy-item-leading>`}
            <div class="nuxy-dm-details-title-text">
              <span class="nuxy-dm-details-name" title=${name}>${name}</span>
              ${status}
            </div>
          </div>
          ${controller.linkNotes.map(
            (note) =>
              html`<nuxy-callout variant=${note.level}
                >${t(note.key, formatNoteParams(note.params))}</nuxy-callout
              >`
          )}
        </div>
        ${info
          ? html`<nuxy-properties-panel
              class="nuxy-dm-details-props"
              title=${t('details.title')}
              rows=${JSON.stringify(
                linkDetailRows(
                  {
                    info,
                    media: preview?.media ?? null,
                    freeBytes: space?.dir === draft.dir ? space.bytes : null,
                    dir: draft.dir,
                  },
                  t,
                  formatDate
                )
              )}
            ></nuxy-properties-panel>`
          : nothing}
      </div>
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

  /** Thumbnails and clips that failed to load; the details panel falls back past them. */
  private failedMedia = new Set<string>()

  private markFailed(url: string): void {
    this.failedMedia.add(url)
    this.requestUpdate()
  }

  /** Silent looping preview clip, else the thumbnail, else nothing (no preview area). */
  private renderPreviewMedia(item: DownloadItem): TemplateResult | typeof nothing {
    const thumbnail =
      item.thumbnail && !this.failedMedia.has(item.thumbnail) ? item.thumbnail : null
    const clip = this.controller?.clipUrl(item) ?? null
    if (clip && !this.failedMedia.has(clip)) {
      return html`<video
        src=${clip}
        poster=${thumbnail ?? nothing}
        muted
        .muted=${true}
        autoplay
        loop
        playsinline
        disablepictureinpicture
        @error=${() => this.markFailed(clip)}
      ></video>`
    }
    if (thumbnail) {
      return html`<img
        src=${thumbnail}
        alt=""
        referrerpolicy="no-referrer"
        @error=${() => this.markFailed(thumbnail)}
      />`
    }
    return nothing
  }

  /**
   * Right panel, top to bottom: the preview clip or thumbnail filling the free height, the
   * name, status and live progress, then the remaining facts.
   */
  private renderDetails(
    item: DownloadItem | null,
    t: TranslateFn
  ): TemplateResult | typeof nothing {
    if (!item) return nothing
    const locale = this.controller?.t.locale || undefined
    const formatDate = (iso: string): string =>
      new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
        new Date(iso)
      )
    const pct = progressPercent(item)
    const media = this.renderPreviewMedia(item)
    return html`
      <div class="nuxy-dm-details">
        ${media === nothing
          ? html`<div class="nuxy-dm-details-spacer"></div>`
          : html`<div class="nuxy-dm-details-preview">${media}</div>`}
        <div class="nuxy-dm-details-header">
          <div class="nuxy-dm-details-title">
            ${media !== nothing
              ? nothing
              : html`<nuxy-item-leading size="md">
                  <nuxy-icon name=${fileIcon(item.fileName)}></nuxy-icon>
                </nuxy-item-leading>`}
            <div class="nuxy-dm-details-title-text">
              <span class="nuxy-dm-details-name" title=${item.fileName}>${item.fileName}</span>
              <span class="nuxy-dm-details-status">${this.statusLabel(item.status, t)}</span>
            </div>
          </div>
          ${showsProgressBar(item)
            ? html`<nuxy-progress-bar
                label=${item.status === 'downloading'
                  ? `${progressText(item)} · ${formatSpeed(item.speedBps)}`
                  : progressText(item)}
                .value=${pct === null ? undefined : item.bytesDownloaded}
                max=${item.totalBytes ?? 100}
                ?show-value=${pct !== null}
              ></nuxy-progress-bar>`
            : nothing}
          ${item.status === 'failed' && item.error
            ? html`<nuxy-callout variant="error">${item.error}</nuxy-callout>`
            : nothing}
        </div>
        <nuxy-properties-panel
          class="nuxy-dm-details-props"
          title=${t('details.title')}
          rows=${JSON.stringify(detailRows(item, t, formatDate))}
        ></nuxy-properties-panel>
      </div>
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
          ? `${this.statusLabel(item.status, t)} — ${[partsText, progressText(item)]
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
                  segments=${JSON.stringify(
                    segments.map((s) => ({ ...s, color: '--control-accent' }))
                  )}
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
                    ?show-value=${knownSize}
                  ></nuxy-progress-bar>
                `
              : nothing}
        </nuxy-list-item-body>
      </nuxy-list-item>
    `
  }
}
