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
import { RemindersController } from './controller.ts'
import type { Reminder } from './types.ts'
import { formatFull } from './utils/format.ts'
import { isDone } from './utils/query.ts'
import { DetailPanelBinding } from '../shared/detail-panel.ts'

@customElement('nuxy-tool-reminders')
export class NuxyToolRemindersElement extends LitElement implements NuxyToolElement {
  /** Right panel: measured so → / ↑↓ only show while it overflows. */
  private detailBinding = new DetailPanelBinding(() => this.controller?.detailPanel)

  protected createRenderRoot(): this {
    return this
  }

  @property({ type: String })
  declare committedQuery: string
  @property({ type: String })
  declare extensionId: string

  private controller: RemindersController | null = null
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
    this.controller = new RemindersController(() => this.requestUpdate())
    this.controller.connect()
    if (this._query) this.controller.setQuery(this._query)
    if (this.committedQuery) this.controller.applyDeeplink(this.committedQuery)
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    this.detailBinding.destroy()
    this.controller?.disconnect()
    this.controller = null
  }

  /** Notification click → `nuxy://com.nuxy.reminders/reminder/<id>` arrives as committedQuery. */
  protected updated(): void {
    this.detailBinding.schedule()
    if (this.committedQuery) this.controller?.applyDeeplink(this.committedQuery)
  }

  render(): TemplateResult | typeof nothing {
    const c = this.controller
    if (!c) return nothing
    const t = c.t.t
    this.style.direction = c.t.dir
    const { reminders, error } = c.state
    const rows = c.rows

    if (reminders === null) {
      return html`<nuxy-loading-state message=${t('loading')}></nuxy-loading-state>`
    }
    const alert = error ? html`<nuxy-alert variant="error">${error}</nuxy-alert>` : nothing
    if (rows.length === 0 && !c.candidate && !c.state.edit) {
      const empty = reminders.length === 0 || c.listQuery.trim() === ''
      return html`${alert}
        <nuxy-empty-state
          message=${empty ? t('empty.none') : t('empty.noMatch')}
          hint=${t('empty.hint')}
        ></nuxy-empty-state>`
    }

    return html`
      ${alert}
      <nuxy-two-panel min-scale="1/4" default-position="2/5">
        <div slot="left">${this.renderList(rows)}</div>
        <div slot="right" ${ref(this.detailBinding.bind)}>${this.renderRight()}</div>
      </nuxy-two-panel>
    `
  }

  private renderList(rows: Reminder[]): TemplateResult {
    const c = this.controller!
    const { selectedIndex, checked } = c.state
    const selecting = checked.length > 0
    return html`
      <nuxy-section-header label=${c.summary}></nuxy-section-header>
      <nuxy-list active-index=${selectedIndex}>
        ${rows.map((r, idx) => this.renderRow(r, idx === selectedIndex, idx, selecting))}
      </nuxy-list>
    `
  }

  private renderRow(r: Reminder, active: boolean, idx: number, selecting: boolean) {
    const c = this.controller!
    const t = c.t.t
    const done = isDone(r)
    const meta = done ? c.due(r.firedAt ?? r.dueAt) : `${c.remaining(r)} · ${c.describeWhen(r)}`
    return html`
      <nuxy-list-item ?active=${active} @click=${() => c.setSelectedIndex(idx)}>
        ${selecting
          ? html`<nuxy-checkbox
              ?checked=${c.isChecked(r.id)}
              aria-label=${r.text}
              @nuxy-checkbox-change=${() => c.toggleChecked(r.id)}
              @click=${(e: Event) => e.stopPropagation()}
            ></nuxy-checkbox>`
          : nothing}
        <nuxy-list-item-body>
          <nuxy-list-item-text>
            ${r.text || t('reminder.untitled')}
            ${r.missed ? html`<nuxy-tag variant="orange">${t('item.missed')}</nuxy-tag>` : nothing}
            ${done && !r.missed
              ? html`<nuxy-tag variant="green">${t('item.done')}</nuxy-tag>`
              : nothing}
            ${r.repeat ? html`<nuxy-tag variant="blue">${t('item.repeat')}</nuxy-tag>` : nothing}
            ${r.snoozedFrom && !done ? html`<nuxy-tag>${t('item.snoozed')}</nuxy-tag>` : nothing}
          </nuxy-list-item-text>
          <nuxy-list-item-meta>${meta}</nuxy-list-item-meta>
        </nuxy-list-item-body>
      </nuxy-list-item>
    `
  }

  private renderRight(): TemplateResult {
    const c = this.controller!
    if (c.state.edit) return this.renderForm()
    const candidate = c.candidate
    if (candidate && c.state.selectedIndex < 0) {
      const t = c.t.t
      return html`
        <nuxy-card-body>
          <nuxy-heading size="sm">${t('form.newTitle')}</nuxy-heading>
          <nuxy-heading size="md">${candidate.text || t('reminder.untitled')}</nuxy-heading>
          <nuxy-text size="sm" variant="muted"
            >${t('form.preview', { time: c.describeWhen(candidate) })}</nuxy-text
          >
        </nuxy-card-body>
      `
    }
    const row = c.selected
    if (!row) return html`<nuxy-empty-state message=${c.t.t('detail.select')}></nuxy-empty-state>`
    return this.renderDetail(row)
  }

  private renderDetail(r: Reminder): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const locale = c.locale
    const done = isDone(r)
    const status = r.missed ? 'missed' : done ? 'done' : 'active'
    const rows: Array<{ label: string; value: string }> = [
      { label: t('detail.status'), value: t(`status.${status}`) },
      { label: t('detail.due'), value: formatFull(r.dueAt, locale) },
    ]
    if (!done) rows.push({ label: t('detail.remaining'), value: c.remaining(r) })
    if (r.repeat) rows.push({ label: t('detail.repeat'), value: c.describeWhen(r) })
    if (r.snoozedFrom) {
      rows.push({ label: t('detail.snoozedFrom'), value: formatFull(r.snoozedFrom, locale) })
    }
    if (r.firedAt) rows.push({ label: t('detail.firedAt'), value: formatFull(r.firedAt, locale) })
    if (r.lastFiredAt) {
      rows.push({ label: t('detail.lastFired'), value: formatFull(r.lastFiredAt, locale) })
    }
    rows.push({ label: t('detail.created'), value: formatFull(r.createdAt, locale) })
    return html`
      <nuxy-card-body>
        <nuxy-heading size="md">${r.text || t('reminder.untitled')}</nuxy-heading>
      </nuxy-card-body>
      <nuxy-card-body>
        <nuxy-properties-panel
          title=${t('detail.properties')}
          rows=${JSON.stringify(rows)}
        ></nuxy-properties-panel>
      </nuxy-card-body>
    `
  }

  /** Edit form: the omnibar types into the highlighted field (↑↓ switches). */
  private renderForm(): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const edit = c.state.edit!
    const preview = c.whenPreview
    return html`
      <nuxy-card-body>
        <nuxy-heading size="sm">${t('form.editTitle')}</nuxy-heading>
      </nuxy-card-body>
      <nuxy-list active-index=${edit.field}>
        <nuxy-list-item ?active=${edit.field === 0}>
          <nuxy-list-item-body>
            <nuxy-list-item-meta>${t('form.text')}</nuxy-list-item-meta>
            <nuxy-list-item-text>${edit.text || t('reminder.untitled')}</nuxy-list-item-text>
          </nuxy-list-item-body>
        </nuxy-list-item>
        <nuxy-list-item ?active=${edit.field === 1}>
          <nuxy-list-item-body>
            <nuxy-list-item-meta>${t('form.time')}</nuxy-list-item-meta>
            <nuxy-list-item-text>${edit.when}</nuxy-list-item-text>
            <nuxy-list-item-meta>
              ${preview
                ? t('form.preview', {
                    time: `${c.describeWhen(preview)} · ${formatFull(preview.dueAt, c.locale)}`,
                  })
                : html`<nuxy-tag variant="red">${t('form.invalid')}</nuxy-tag>`}
            </nuxy-list-item-meta>
          </nuxy-list-item-body>
        </nuxy-list-item>
      </nuxy-list>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-tool-reminders': NuxyToolRemindersElement
  }
}
