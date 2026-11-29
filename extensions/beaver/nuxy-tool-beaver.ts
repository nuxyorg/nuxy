import {
  LitElement,
  html,
  nothing,
  customElement,
  property,
  type TemplateResult,
} from '@nuxyorg/core'
import type { NuxyToolElement } from '@nuxyorg/core'
import { BeaverController } from './controller.ts'
import type { FormatView, MediaRowView, PreviewResult, SubtitleView, TabView } from './types.ts'
import { formatBytes, formatSeconds, minutesAgo, rowLabel } from './utils/view.ts'

const STYLES = html`<style>
  nuxy-tool-beaver .beaver-preview {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-2);
    margin: var(--space-3);
    padding: var(--space-2);
    border-radius: var(--radius-md);
    background: var(--surface-overlay);
    flex-shrink: 0;
  }
  nuxy-tool-beaver .beaver-preview__image {
    max-width: 100%;
    max-height: 320px;
    object-fit: contain;
    border-radius: var(--radius-sm);
  }
  nuxy-tool-beaver .beaver-preview__text {
    width: 100%;
    max-height: 320px;
    margin: 0;
    overflow: auto;
    white-space: pre-wrap;
    word-break: break-word;
    font-family: var(--font-mono);
    font-size: var(--font-xs);
    color: var(--text-secondary);
  }
  nuxy-tool-beaver .beaver-preview__note {
    color: var(--text-muted);
    font-size: var(--font-xs);
  }
</style>`

@customElement('nuxy-tool-beaver')
export class NuxyToolBeaverElement extends LitElement implements NuxyToolElement {
  protected createRenderRoot(): this {
    return this
  }

  @property({ type: String })
  declare committedQuery: string
  @property({ type: String })
  declare extensionId: string

  private controller: BeaverController | null = null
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
    this.controller = new BeaverController(() => this.requestUpdate())
    this.controller.connect()
    if (this._query) this.controller.setQuery(this._query)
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
    this.style.direction = c.t.dir
    const s = c.state

    const repair = s.confirmRepair
      ? html`<nuxy-alert variant="warning">${t('repair.confirm')}</nuxy-alert>`
      : nothing
    const error = s.error ? html`<nuxy-alert variant="error">${s.error}</nuxy-alert>` : nothing

    if (!s.loaded) {
      return html`<nuxy-loading-state message=${t('loading')}></nuxy-loading-state>`
    }

    if (s.tabs.length === 0) {
      return html`
        ${repair}${error}
        <nuxy-empty-state
          title=${s.paired ? t('empty.pairedTitle') : t('empty.unpairedTitle')}
          message=${s.paired ? t('empty.pairedMessage') : t('empty.unpairedMessage')}
          hint=${t('empty.keyId', { keyId: s.keyId })}
        ></nuxy-empty-state>
      `
    }

    const tabs = c.visibleTabs
    if (tabs.length === 0) {
      return html`${repair}${error}<nuxy-empty-state
          message=${t('empty.noMatch')}
        ></nuxy-empty-state>`
    }

    return html`
      ${STYLES}${repair}${error}
      <nuxy-two-panel min-scale="1/5" default-position="1/4">
        <div slot="left">${this.renderTabs(tabs)}</div>
        <nuxy-two-panel slot="right" min-scale="1/4" default-position="1/2">
          <div slot="left">${this.renderMiddle()}</div>
          <div slot="right">${this.renderDetails()}</div>
        </nuxy-two-panel>
      </nuxy-two-panel>
    `
  }

  private renderTabs(tabs: TabView[]): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const now = Date.now()
    const focused = c.state.listFocused && c.state.focus === 'tabs' && !c.state.formats
    const selected = Math.min(c.state.tabIndex, tabs.length - 1)
    return html`
      <nuxy-list active-index=${focused ? selected : -1}>
        ${tabs.map((tab, i) => {
          const age = minutesAgo(tab.lastSeen, now)
          return html`
            <nuxy-list-item ?active=${i === selected && focused}>
              <nuxy-list-item-body>
                <nuxy-list-item-text ?active=${i === selected}
                  >${tab.title || tab.host || t('tab.untitled')}</nuxy-list-item-text
                >
                <nuxy-list-item-meta
                  >${[
                    tab.host,
                    t('tab.count', { count: tab.rows.length }, tab.rows.length),
                    age === 0 ? t('tab.justNow') : t('tab.minutesAgo', { count: age }, age),
                  ]
                    .filter(Boolean)
                    .join(' · ')}</nuxy-list-item-meta
                >
              </nuxy-list-item-body>
            </nuxy-list-item>
          `
        })}
      </nuxy-list>
    `
  }

  private renderMiddle(): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const s = c.state
    if (s.formats) return this.renderFormats(s.formats.title, s.formats.list, s.formats.subtitles)
    const tab = c.selectedTab
    if (!tab) return html`<nuxy-empty-state message=${t('empty.selectTab')}></nuxy-empty-state>`
    const focused = s.listFocused && s.focus === 'media'
    const selected = Math.min(s.rowIndex, tab.rows.length - 1)
    return html`
      <nuxy-section-header
        label=${tab.title || tab.host}
        description=${t('tab.source', { host: tab.host || '—', browser: tab.browser })}
      ></nuxy-section-header>
      <nuxy-list active-index=${focused ? selected : -1}>
        ${tab.rows.map((row, i) => this.renderRow(tab, row, i === selected, focused))}
      </nuxy-list>
    `
  }

  /** Third panel: preview and details of the selected row. */
  private renderDetails(): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const tab = c.selectedTab
    const row = c.selectedRow
    if (!tab || !row)
      return html`<nuxy-empty-state message=${t('preview.none')}></nuxy-empty-state>`
    // In the format list, a subtitle under the cursor shows its own text.
    const sub = c.selectedSubtitle
    if (sub) {
      return html`
        <nuxy-section-header
          label=${sub.name}
          description=${[sub.lang, sub.ext].filter(Boolean).join(' · ')}
        ></nuxy-section-header>
        ${this.renderPreviewResult(c.subtitlePreviewOf(sub.key))}
      `
    }
    const ref = { tabId: tab.id, mediaId: row.id }
    const track = c.audioTrackLabel(ref, row)
    const rows = [
      { label: t('details.kind'), value: t(`kind.${row.kind}`) },
      { label: t('details.quality'), value: row.quality },
      { label: t('details.size'), value: formatBytes(row.size) },
      { label: t('details.duration'), value: formatSeconds(row.duration) },
      { label: t('details.audio'), value: track },
      { label: t('details.host'), value: row.host },
      { label: t('details.file'), value: row.file },
    ].filter((r): r is { label: string; value: string } => !!r.value)
    return html`
      <nuxy-section-header label=${rowLabel(row, t(`kind.${row.kind}`))}></nuxy-section-header>
      ${this.renderPreview(tab, row)}
      <nuxy-properties-panel
        title=${t('details.title')}
        rows=${JSON.stringify(rows)}
      ></nuxy-properties-panel>
    `
  }

  /** Image, text or cover thumbnail of the selected row (fetched by the backend). */
  private renderPreview(tab: TabView, row: MediaRowView): TemplateResult {
    const c = this.controller!
    return this.renderPreviewResult(
      row.preview ? c.previewOf({ tabId: tab.id, mediaId: row.id }) : null
    )
  }

  private renderPreviewResult(res: PreviewResult | null | 'loading' | undefined): TemplateResult {
    const t = this.controller!.t.t
    if (res === undefined || res === 'loading' || res === null) {
      return html`<div class="beaver-preview">
        <span class="beaver-preview__note"
          >${res === 'loading' ? t('preview.loading') : t('preview.none')}</span
        >
      </div>`
    }
    if (res.type === 'text') {
      return html`<div class="beaver-preview">
        <pre class="beaver-preview__text">${res.data}</pre>
        ${res.truncated
          ? html`<span class="beaver-preview__note">${t('preview.truncated')}</span>`
          : nothing}
      </div>`
    }
    // Image or cover thumbnail.
    return html`<div class="beaver-preview">
      <img class="beaver-preview__image" src=${res.data} alt="" />
    </div>`
  }

  private renderRow(
    tab: TabView,
    row: MediaRowView,
    selected: boolean,
    focused: boolean
  ): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const ref = { tabId: tab.id, mediaId: row.id }
    const loading =
      c.state.formatsLoading?.tabId === tab.id && c.state.formatsLoading?.mediaId === row.id
    const started = row.started || c.isStarting(ref)
    const track = selected ? c.audioTrackLabel(ref, row) : null
    const meta = [
      row.host,
      row.quality,
      row.variants ? t('row.variants', { count: row.variants + 1 }, row.variants + 1) : null,
      row.subtitles ? t('row.subtitles', { count: row.subtitles }, row.subtitles) : null,
      formatBytes(row.size),
      formatSeconds(row.duration),
      track ? t('row.audio', { track }) : null,
    ]
      .filter(Boolean)
      .join(' · ')
    return html`
      <nuxy-list-item ?active=${selected && focused}>
        <nuxy-list-item-body>
          <nuxy-list-item-text ?active=${selected} variant=${started ? 'success' : 'default'}
            >${rowLabel(row, t(`kind.${row.kind}`))}</nuxy-list-item-text
          >
          <nuxy-list-item-meta>${meta}</nuxy-list-item-meta>
        </nuxy-list-item-body>
        <nuxy-tag>${t(`kind.${row.kind}`)}</nuxy-tag>
        ${row.isLive ? html`<nuxy-tag variant="red">${t('row.live')}</nuxy-tag>` : nothing}
        ${loading ? html`<nuxy-tag variant="blue">${t('row.loading')}</nuxy-tag>` : nothing}
        ${started ? html`<nuxy-tag variant="green">${t('row.started')}</nuxy-tag>` : nothing}
      </nuxy-list-item>
    `
  }

  private renderFormats(
    title: string,
    list: FormatView[],
    subtitles: SubtitleView[]
  ): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const index = c.state.formatIndex
    const subIndex = index - list.length
    if (list.length === 0 && subtitles.length === 0) {
      return html`<nuxy-empty-state message=${t('formats.none')}></nuxy-empty-state>`
    }
    return html`
      <nuxy-section-header
        label=${title}
        description=${`${t('formats.title')} · ${t('formats.hint')}`}
      ></nuxy-section-header>
      <nuxy-list active-index=${subIndex < 0 ? index : -1}>
        ${list.map((f, i) => {
          const marks = c.state.marks
          const marked =
            marks.video === f.formatId
              ? t('formats.markedVideo')
              : marks.audio.includes(f.formatId)
                ? t('formats.markedAudio')
                : null
          return html`
            <nuxy-list-item ?active=${i === c.state.formatIndex}>
              <nuxy-list-item-body>
                <nuxy-list-item-text
                  ?active=${i === c.state.formatIndex}
                  variant=${marked ? 'success' : 'default'}
                  >${f.best ? f.resolution : `${f.resolution} · ${f.ext}`}</nuxy-list-item-text
                >
                <nuxy-list-item-meta
                  >${[f.note, formatBytes(f.filesize), f.formatId]
                    .filter(Boolean)
                    .join(' · ')}</nuxy-list-item-meta
                >
              </nuxy-list-item-body>
              ${marked ? html`<nuxy-tag variant="green">${marked}</nuxy-tag>` : nothing}
            </nuxy-list-item>
          `
        })}
      </nuxy-list>
      ${subtitles.length ? this.renderSubtitles(subtitles, subIndex) : nothing}
    `
  }

  /** Subtitles after the formats; Space marks them for embedding. */
  private renderSubtitles(subtitles: SubtitleView[], active: number): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    return html`
      <nuxy-section-header label=${t('formats.subtitles')}></nuxy-section-header>
      <nuxy-list active-index=${active}>
        ${subtitles.map((sub, i) => {
          const marked = c.state.marks.subtitles.includes(sub.key)
          return html`
            <nuxy-list-item ?active=${i === active}>
              <nuxy-list-item-body>
                <nuxy-list-item-text
                  ?active=${i === active}
                  variant=${marked ? 'success' : 'default'}
                  >${sub.name}</nuxy-list-item-text
                >
                <nuxy-list-item-meta
                  >${[sub.lang, sub.ext].filter(Boolean).join(' · ')}</nuxy-list-item-meta
                >
              </nuxy-list-item-body>
              ${sub.source === 'page'
                ? html`<nuxy-tag>${t('formats.fromPage')}</nuxy-tag>`
                : nothing}
              ${marked
                ? html`<nuxy-tag variant="green">${t('formats.markedSubtitle')}</nuxy-tag>`
                : nothing}
            </nuxy-list-item>
          `
        })}
      </nuxy-list>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-tool-beaver': NuxyToolBeaverElement
  }
}
