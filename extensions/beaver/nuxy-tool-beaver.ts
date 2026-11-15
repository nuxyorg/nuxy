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
import type { FormatView, MediaRowView, TabView } from './types.ts'
import { formatBytes, formatSeconds, minutesAgo } from './utils/view.ts'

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
      ${repair}${error}
      <nuxy-two-panel min-scale="1/4" default-position="1/3">
        <div slot="left">${this.renderTabs(tabs)}</div>
        <div slot="right">${this.renderRight()}</div>
      </nuxy-two-panel>
    `
  }

  private renderTabs(tabs: TabView[]): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const now = Date.now()
    const focused = c.state.focus === 'tabs' && !c.state.formats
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

  private renderRight(): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const s = c.state
    if (s.formats) return this.renderFormats(s.formats.title, s.formats.list)
    const tab = c.selectedTab
    if (!tab) return html`<nuxy-empty-state message=${t('empty.selectTab')}></nuxy-empty-state>`
    const focused = s.focus === 'media'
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
            >${row.title || row.file}</nuxy-list-item-text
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

  private renderFormats(title: string, list: FormatView[]): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    if (list.length === 0) {
      return html`<nuxy-empty-state message=${t('formats.none')}></nuxy-empty-state>`
    }
    return html`
      <nuxy-section-header label=${title} description=${t('formats.title')}></nuxy-section-header>
      <nuxy-list active-index=${c.state.formatIndex}>
        ${list.map(
          (f, i) => html`
            <nuxy-list-item ?active=${i === c.state.formatIndex}>
              <nuxy-list-item-body>
                <nuxy-list-item-text ?active=${i === c.state.formatIndex}
                  >${f.resolution} · ${f.ext}</nuxy-list-item-text
                >
                <nuxy-list-item-meta
                  >${[f.note, formatBytes(f.filesize), f.formatId]
                    .filter(Boolean)
                    .join(' · ')}</nuxy-list-item-meta
                >
              </nuxy-list-item-body>
            </nuxy-list-item>
          `
        )}
      </nuxy-list>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-tool-beaver': NuxyToolBeaverElement
  }
}
