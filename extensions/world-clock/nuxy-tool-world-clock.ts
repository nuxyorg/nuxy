// cspell:words gweather Gweather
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
import { WorldClockController, type Row } from './controller.ts'
import { workTagVariant } from './utils/planner.ts'
import {
  formatDate,
  formatDateTime,
  formatTime,
  formatUtcOffset,
  nextDstChange,
  offsetMinutes,
} from './utils/tz.ts'
import { DetailPanelBinding } from '../shared/detail-panel.ts'

@customElement('nuxy-tool-world-clock')
export class NuxyToolWorldClockElement extends LitElement implements NuxyToolElement {
  /** Right panel: measured so → / ↑↓ only show while it overflows. */
  private detailBinding = new DetailPanelBinding(() => this.controller?.detailPanel)

  protected createRenderRoot(): this {
    return this
  }

  @property({ type: String })
  declare committedQuery: string
  @property({ type: String })
  declare extensionId: string

  private controller: WorldClockController | null = null
  private _query = ''
  /** next DST change per zone, recomputed at most once per day. */
  private dstCache = new Map<string, { day: number; value: ReturnType<typeof nextDstChange> }>()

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
    this.controller = new WorldClockController(() => this.requestUpdate())
    this.controller.connect()
    if (this._query) this.controller.setQuery(this._query)
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    this.detailBinding.destroy()
    this.controller?.disconnect()
    this.controller = null
  }

  protected updated(): void {
    this.detailBinding.schedule()
  }

  render(): TemplateResult | typeof nothing {
    const c = this.controller
    if (!c) return nothing
    const t = c.t.t
    this.style.direction = c.t.dir
    const { data, loading, error } = c.state
    if (!data) {
      if (error) {
        return html`<nuxy-alert variant="danger">${t('alert.loadFailed', { error })}</nuxy-alert>`
      }
      if (loading) return html`<nuxy-loading-state message=${t('loading')}></nuxy-loading-state>`
    }
    return html`
      <nuxy-two-panel min-scale="1/4" default-position="2/5">
        <div slot="left">${this.renderLeft()}</div>
        <div slot="right" ${ref(this.detailBinding.bind)}>${this.renderRight()}</div>
      </nuxy-two-panel>
    `
  }

  private renderLeft(): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const { data, error, selectedIndex, checked, searching } = c.state
    const rows = c.rows
    const cityRows = rows.filter((r) => r.kind !== 'add')
    const addRows = rows.filter((r) => r.kind === 'add')
    const text = c.parsed.planner ? '' : c.parsed.text
    const selecting = checked.length > 0

    return html`
      ${error
        ? html`<nuxy-alert variant="danger">${t('alert.loadFailed', { error })}</nuxy-alert>`
        : nothing}
      ${data && !data.gweather
        ? html`<nuxy-alert variant="info">${t('alert.noGweather')}</nuxy-alert>`
        : nothing}
      <nuxy-section-header
        label=${c.plannerHeader ?? c.summary}
        description=${data?.gnome.available && data.gnome.sync ? t('alert.gnomeSync') : ''}
      ></nuxy-section-header>
      <nuxy-list active-index=${selectedIndex}>
        ${cityRows.map((row, idx) => this.renderRow(row, idx, idx === selectedIndex, selecting))}
        ${addRows.length
          ? html`<nuxy-section-header label=${t('section.add')}></nuxy-section-header>
              ${addRows.map((row, i) => {
                const idx = cityRows.length + i
                return this.renderRow(row, idx, idx === selectedIndex, false)
              })}`
          : nothing}
      </nuxy-list>
      ${searching && addRows.length === 0
        ? html`<nuxy-shimmer-text size="xs" text=${t('loading')}></nuxy-shimmer-text>`
        : nothing}
      ${!searching && text && addRows.length === 0 && cityRows.length === 0
        ? html`<nuxy-empty-state
            message=${t('empty.noResults', { query: text })}
          ></nuxy-empty-state>`
        : nothing}
      ${!text && !c.parsed.planner && c.saved.length === 0
        ? html`<nuxy-empty-state
            title=${t('empty.noCities')}
            message=${t('empty.hint')}
          ></nuxy-empty-state>`
        : nothing}
    `
  }

  private renderRow(row: Row, idx: number, active: boolean, selecting: boolean): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const v = c.view(row)
    const meta = [
      row.kind === 'add' ? row.country || row.tz : row.country,
      row.kind === 'local' ? t('local') : v.diff,
      v.day !== 0 ? c.dayLabel(v.day) : '',
    ]
      .filter(Boolean)
      .join(' · ')
    return html`
      <nuxy-list-item ?active=${active} @click=${() => c.setSelectedIndex(idx)}>
        ${selecting && row.kind === 'saved'
          ? html`<nuxy-checkbox
              ?checked=${c.isChecked(row.id)}
              aria-label=${row.name}
              @nuxy-checkbox-change=${() => c.toggleChecked(row)}
              @click=${(e: Event) => e.stopPropagation()}
            ></nuxy-checkbox>`
          : nothing}
        <nuxy-item-leading>
          <nuxy-icon name=${row.kind === 'add' ? 'plus' : v.daytime ? 'sun' : 'moon'}></nuxy-icon>
        </nuxy-item-leading>
        <nuxy-list-item-body>
          <nuxy-list-item-text>${row.name}</nuxy-list-item-text>
          <nuxy-list-item-meta>${meta}</nuxy-list-item-meta>
        </nuxy-list-item-body>
        <nuxy-list-item-actions>
          ${v.work
            ? html`<nuxy-tag variant=${workTagVariant(v.work)}>${v.time}</nuxy-tag>`
            : html`<nuxy-text size="md" bold>${v.time}</nuxy-text>`}
        </nuxy-list-item-actions>
      </nuxy-list-item>
    `
  }

  private nextDst(tz: string, now: number): ReturnType<typeof nextDstChange> {
    const day = Math.floor(now / 86_400_000)
    const hit = this.dstCache.get(tz)
    if (hit && hit.day === day) return hit.value
    const value = nextDstChange(tz, now)
    this.dstCache.set(tz, { day, value })
    return value
  }

  private renderRight(): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const row = c.selected
    if (!row) return html`<nuxy-empty-state message=${t('detail.select')}></nuxy-empty-state>`
    const now = c.state.now
    const locale = c.locale
    const tz = row.tz
    const offset = offsetMinutes(now, tz)
    const dst = this.nextDst(tz, now)
    const v = c.view(row)
    const props = [
      { label: t('detail.date'), value: formatDate(now, tz, locale) },
      { label: t('detail.zone'), value: tz },
      { label: t('detail.offset'), value: formatUtcOffset(offset) },
      ...(row.kind !== 'local' ? [{ label: t('detail.diff'), value: v.diff }] : []),
      ...(row.country ? [{ label: t('detail.country'), value: row.country }] : []),
      {
        label: t('detail.nextDst'),
        value: dst
          ? t('detail.dstChange', {
              date: formatDateTime(dst.at, tz, locale, c.hour12),
              from: formatUtcOffset(dst.before),
              to: formatUtcOffset(dst.after),
            })
          : t('detail.noDst'),
      },
    ]
    const planner = c.parsed.planner
    return html`
      <nuxy-card-body>
        <nuxy-text size="sm" variant="muted"
          >${row.kind === 'local' ? t('local') : row.name}</nuxy-text
        >
        <nuxy-heading level="1">${formatTime(now, tz, locale, c.hour12)}</nuxy-heading>
        <nuxy-text size="sm">${row.kind === 'local' ? row.name : (row.country ?? '')}</nuxy-text>
      </nuxy-card-body>
      ${planner && v.work
        ? html`<nuxy-card-body>
            <nuxy-text size="xs" variant="muted">${t('detail.slot')}</nuxy-text>
            <nuxy-tag variant=${workTagVariant(v.work)}
              >${v.time} · ${t(`work.${v.work}`)}</nuxy-tag
            >
          </nuxy-card-body>`
        : nothing}
      ${row.kind === 'add'
        ? html`<nuxy-card-body
            ><nuxy-text size="xs" variant="muted"
              >${t('detail.notSaved')}</nuxy-text
            ></nuxy-card-body
          >`
        : nothing}
      <nuxy-card-body>
        <nuxy-properties-panel rows=${JSON.stringify(props)}></nuxy-properties-panel>
      </nuxy-card-body>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-tool-world-clock': NuxyToolWorldClockElement
  }
}
