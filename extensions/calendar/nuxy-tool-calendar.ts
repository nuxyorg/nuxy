// cspell:words prefs rrule rrggbb gobject caldav neighbour colours colour freqs
import {
  LitElement,
  html,
  nothing,
  customElement,
  property,
  type TemplateResult,
} from '@nuxyorg/core'
import type { NuxyToolElement } from '@nuxyorg/core'
import { CalendarController } from './controller.ts'
import type { CalendarEvent } from './types.ts'
import {
  dayLabel,
  describeRrule,
  formatEventTime,
  formatLongDate,
  formatMonthTitle,
  formatShortDate,
  safeColor,
} from './utils/format.ts'
import { FORM_FIELDS, fieldKind, type FormField } from './utils/form.ts'
import { buildGrid, dayKey, gridCellDate, sameDay, weekdayLabels } from './utils/grid.ts'

const DOT_STYLE =
  'display:inline-block;flex:none;width:var(--space-2);height:var(--space-2);border-radius:50%;margin-inline-end:var(--space-2);'

@customElement('nuxy-tool-calendar')
export class NuxyToolCalendarElement extends LitElement implements NuxyToolElement {
  protected createRenderRoot(): this {
    return this
  }

  @property({ type: String })
  declare committedQuery: string
  @property({ type: String })
  declare extensionId: string

  private controller: CalendarController | null = null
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
    this.controller = new CalendarController(() => this.requestUpdate())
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
    this.style.direction = c.t.dir
    const t = c.t.t
    if (c.mode === 'error') return this.renderError()
    if (c.isLoading && c.allEvents.length === 0 && c.state.sources.length === 0) {
      return html`<nuxy-loading-state message=${t('loading')}></nuxy-loading-state>`
    }
    return html`
      ${c.state.error
        ? html`<nuxy-alert variant="danger"
            >${t('errors.load')}: ${c.state.error.message}</nuxy-alert
          >`
        : nothing}
      <nuxy-two-panel min-scale="1/4" default-position="2/5">
        <div slot="left">${c.view === 'agenda' ? this.renderAgenda() : this.renderMonth()}</div>
        <div slot="right">${this.renderRight()}</div>
      </nuxy-two-panel>
    `
  }

  private renderError(): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const err = c.state.error!
    if (err.code === 'missing-deps') {
      return html`
        <nuxy-alert variant="danger">${t('errors.missingDeps')}</nuxy-alert>
        <nuxy-empty-state
          title=${t('errors.missingDepsTitle')}
          message=${t('errors.missingDepsHint', {
            packages: 'evolution-data-server python-gobject',
          })}
        ></nuxy-empty-state>
      `
    }
    return html`<nuxy-empty-state
      title=${t('errors.load')}
      error=${err.message}
      hint=${t('errors.retryHint')}
    ></nuxy-empty-state>`
  }

  // ── Left: agenda ──────────────────────────────────────────────────────────

  private renderAgenda(): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const groups = c.groups
    if (groups.length === 0) {
      if (c.isLoading) {
        return html`<nuxy-shimmer-text size="sm" text=${t('loading')}></nuxy-shimmer-text>`
      }
      return html`<nuxy-empty-state
        message=${c.parsed.text ? t('empty.noMatch', { query: c.parsed.text }) : t('empty.agenda')}
        hint=${t('empty.hint')}
      ></nuxy-empty-state>`
    }
    const { selectedIndex, checked, now } = c.state
    const selecting = checked.length > 0
    let index = 0
    return html`
      <nuxy-section-header label=${c.summary}></nuxy-section-header>
      <nuxy-list active-index=${selectedIndex}>
        ${groups.map(
          (g) => html`
            <nuxy-section-header
              label=${dayLabel(g.date, now, c.locale, c.dayLabels)}
              description=${sameDay(g.date, now) ? formatShortDate(g.date, c.locale) : ''}
            ></nuxy-section-header>
            ${g.events.map((e) => {
              const i = index++
              return this.renderEventRow(e, i === selectedIndex, selecting, () =>
                c.setSelectedIndex(i)
              )
            })}
          `
        )}
      </nuxy-list>
    `
  }

  private renderEventRow(
    e: CalendarEvent,
    active: boolean,
    selecting: boolean,
    onClick: () => void
  ): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const color = safeColor(e.color)
    const time = formatEventTime(e, c.locale, c.dayLabels)
    return html`
      <nuxy-list-item ?active=${active} @click=${onClick}>
        ${selecting
          ? html`<nuxy-checkbox
              ?checked=${c.isChecked(e.key)}
              aria-label=${e.summary}
              @nuxy-checkbox-change=${() => c.toggleChecked(e)}
              @click=${(ev: Event) => ev.stopPropagation()}
            ></nuxy-checkbox>`
          : nothing}
        <span
          aria-hidden="true"
          style=${`${DOT_STYLE}background:${color ?? 'var(--accent)'};`}
        ></span>
        <nuxy-list-item-body>
          <nuxy-list-item-text>
            ${e.summary || t('detail.untitled')}
            ${e.recurring
              ? html`<nuxy-tag variant="blue">${t('item.recurring')}</nuxy-tag>`
              : nothing}
          </nuxy-list-item-text>
          <nuxy-list-item-meta
            >${e.location ? `${time} · ${e.location}` : time}</nuxy-list-item-meta
          >
        </nuxy-list-item-body>
      </nuxy-list-item>
    `
  }

  // ── Left: month grid ──────────────────────────────────────────────────────

  private renderMonth(): TemplateResult {
    const c = this.controller!
    const day = c.selectedDay
    const year = day.getFullYear()
    const month = day.getMonth()
    const weekStart = c.state.prefs.weekStart
    const cells = buildGrid(year, month, weekStart)
    const dots = c.monthDots
    const today = c.state.now
    const activeIndex = cells.findIndex(
      (cell) => cell.monthOffset === 0 && cell.day === day.getDate()
    )
    const rowStyle = 'display:grid;grid-template-columns:repeat(7,1fr);text-align:center;'
    return html`
      <nuxy-section-header
        label=${formatMonthTitle(day, c.locale)}
        description=${c.summary}
      ></nuxy-section-header>
      <div style=${rowStyle} aria-hidden="true">
        ${weekdayLabels(weekStart, c.locale).map(
          (w) => html`<nuxy-text size="xs" variant="muted">${w}</nuxy-text>`
        )}
      </div>
      <nuxy-grid cols="7" active-index=${activeIndex}>
        ${cells.map((cell) => {
          const date = gridCellDate(year, month, cell)
          const hasEvents = dots.has(dayKey(date))
          const isToday = sameDay(date, today)
          return html`
            <nuxy-grid-item
              ?active=${cell.monthOffset === 0 && cell.day === day.getDate()}
              aria-label=${formatLongDate(date, c.locale)}
              @click=${() => c.selectDay(date)}
            >
              <nuxy-text
                size="sm"
                variant=${cell.monthOffset === 0 ? (isToday ? 'accent' : 'default') : 'muted'}
              >
                ${cell.day}</nuxy-text
              >
              <span
                aria-hidden="true"
                style=${`${DOT_STYLE}margin:0;width:var(--space-1);height:var(--space-1);background:${hasEvents ? 'var(--accent)' : 'transparent'};`}
              ></span>
            </nuxy-grid-item>
          `
        })}
      </nuxy-grid>
    `
  }

  // ── Right panel ───────────────────────────────────────────────────────────

  private renderRight(): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    if (c.state.confirm) return this.renderConfirm()
    if (c.state.form) return this.renderForm()
    if (c.view === 'month') return this.renderDay()
    const e = c.current
    if (!e) return html`<nuxy-empty-state message=${t('detail.select')}></nuxy-empty-state>`
    return this.renderDetail(e)
  }

  private renderDay(): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const events = c.dayEvents
    const { dayFocus, dayIndex, now } = c.state
    return html`
      <nuxy-card-body>
        <nuxy-heading size="sm"
          >${dayLabel(c.selectedDay, now, c.locale, c.dayLabels)}</nuxy-heading
        >
        <nuxy-text size="xs" variant="muted">${formatLongDate(c.selectedDay, c.locale)}</nuxy-text>
      </nuxy-card-body>
      ${events.length === 0
        ? html`<nuxy-empty-state message=${t('empty.day')}></nuxy-empty-state>`
        : html`<nuxy-list active-index=${dayFocus ? dayIndex : -1}>
            ${events.map((e, i) =>
              this.renderEventRow(e, dayFocus && i === dayIndex, false, () => {})
            )}
          </nuxy-list>`}
      ${dayFocus && c.current ? this.renderDetail(c.current) : nothing}
    `
  }

  private renderDetail(e: CalendarEvent): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const rows: Array<{ label: string; value: string }> = [
      {
        label: t('detail.when'),
        value: `${formatLongDate(e.startMs, c.locale)} · ${formatEventTime(e, c.locale, c.dayLabels)}`,
      },
      { label: t('detail.calendar'), value: e.calendarName },
    ]
    const repeat = describeRrule(e.rrule, (freq, interval) =>
      t(`repeat.${freq}`, { count: interval }, interval)
    )
    if (repeat) rows.push({ label: t('detail.repeat'), value: repeat })
    else if (e.recurring) rows.push({ label: t('detail.repeat'), value: t('item.recurring') })
    if (e.alarms.length) {
      rows.push({
        label: t('detail.reminder'),
        value: e.alarms.map((m) => t('form.reminderBefore', { count: m }, m)).join(', '),
      })
    }
    if (e.organizer) rows.push({ label: t('detail.organizer'), value: e.organizer })
    if (e.attendees.length)
      rows.push({ label: t('detail.attendees'), value: e.attendees.join(', ') })
    return html`
      <nuxy-card-body>
        <nuxy-heading size="md">${e.summary || t('detail.untitled')}</nuxy-heading>
        ${e.readonly ? html`<nuxy-tag variant="orange">${t('item.readOnly')}</nuxy-tag>` : nothing}
        ${e.location
          ? html`<nuxy-link @click=${() => c.openMap()}>${e.location}</nuxy-link>`
          : nothing}
      </nuxy-card-body>
      <nuxy-card-body>
        <nuxy-properties-panel
          title=${t('detail.title')}
          rows=${JSON.stringify(rows)}
        ></nuxy-properties-panel>
      </nuxy-card-body>
      ${e.description
        ? html`<nuxy-card-body><nuxy-text size="sm">${e.description}</nuxy-text></nuxy-card-body>`
        : nothing}
    `
  }

  private renderConfirm(): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const confirm = c.state.confirm!
    const count = confirm.events.length
    const title =
      confirm.action === 'delete'
        ? t('confirm.deleteTitle', { count }, count)
        : t('confirm.updateTitle')
    const options =
      confirm.action === 'delete'
        ? [t('confirm.deleteThis', { count }, count), t('confirm.deleteAll', { count }, count)]
        : [t('confirm.updateThis'), t('confirm.updateAll')]
    return html`
      <nuxy-card-body>
        <nuxy-heading size="sm">${title}</nuxy-heading>
        <nuxy-text size="xs" variant="muted">${t('confirm.hint')}</nuxy-text>
      </nuxy-card-body>
      <nuxy-list active-index=${confirm.index}>
        ${options.map(
          (label, i) => html`
            <nuxy-list-item ?active=${i === confirm.index}>
              <nuxy-list-item-body>
                <nuxy-list-item-text>${label}</nuxy-list-item-text>
              </nuxy-list-item-body>
            </nuxy-list-item>
          `
        )}
      </nuxy-list>
    `
  }

  private renderForm(): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const form = c.state.form!
    const preview = c.formPreview
    let previewText: string
    if (preview?.ok) {
      previewText = `${formatLongDate(preview.start, c.locale)} · ${formatEventTime(
        { startMs: preview.start, endMs: preview.end, allDay: preview.allDay },
        c.locale,
        c.dayLabels
      )}`
    } else {
      previewText = preview ? t(`form.errors.${preview.error}`) : ''
    }
    return html`
      <nuxy-card-body>
        <nuxy-heading size="sm"
          >${form.mode === 'create' ? t('form.createTitle') : t('form.editTitle')}</nuxy-heading
        >
        <nuxy-text size="xs" variant=${preview?.ok ? 'muted' : 'danger'}>${previewText}</nuxy-text>
      </nuxy-card-body>
      <nuxy-list active-index=${form.focus}>
        ${FORM_FIELDS.map((field, i) => this.renderField(field, i === form.focus, i))}
      </nuxy-list>
    `
  }

  private renderField(field: FormField, active: boolean, index: number): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const values = c.state.form!.values
    const kind = fieldKind(field)
    let value: TemplateResult | string
    if (kind === 'toggle') {
      value = html`<nuxy-switch
        ?checked=${values.allDay}
        @nuxy-switch-change=${() => c.toggleAllDay()}
      ></nuxy-switch>`
    } else if (kind === 'select') {
      const current = String(values[field])
      const option = c.optionsFor(field).find((o) => o.value === current)
      value = option?.label ?? (field === 'calendar' ? c.sourceName(current) : '—')
    } else {
      const text = String(values[field] ?? '')
      value = text || t(`form.placeholders.${field}`)
    }
    return html`
      <nuxy-list-item ?active=${active} @click=${() => c.focusField(index)}>
        <nuxy-list-item-body>
          <nuxy-list-item-text>${t(`form.fields.${field}`)}</nuxy-list-item-text>
          ${kind === 'toggle' ? nothing : html`<nuxy-list-item-meta>${value}</nuxy-list-item-meta>`}
        </nuxy-list-item-body>
        ${kind === 'toggle'
          ? html`<nuxy-list-item-actions>${value}</nuxy-list-item-actions>`
          : nothing}
      </nuxy-list-item>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-tool-calendar': NuxyToolCalendarElement
  }
}
