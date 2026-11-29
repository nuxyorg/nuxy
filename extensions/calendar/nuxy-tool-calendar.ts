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
  relativeDays,
  safeColor,
} from './utils/format.ts'
import { FORM_FIELDS, fieldKind, type FormField } from './utils/form.ts'
import { buildGrid, dayKey, gridCellDate, sameDay, weekdayLabels } from './utils/grid.ts'

const MAX_CHIPS = 2
const MONTH_PANEL_STYLE = 'display:flex;flex-direction:column;'
// Structural layout only; colours come from theme tokens.
const MONTH_HEADER_STYLE =
  'display:flex;align-items:baseline;gap:var(--space-2);padding:var(--space-3) var(--space-4) var(--space-1);'
// The weekday row sizes to its labels; every week row shares the rest equally.
const MONTH_GRID_STYLE =
  'flex:1;min-height:0;grid-template-rows:auto;grid-auto-rows:minmax(0,1fr);--highlight-bg:var(--surface-accent-subtle);--highlight-border:var(--accent);'
const WEEKDAY_STYLE = 'text-align:start;padding:var(--space-1) var(--space-2);'
const CELL_HEAD_STYLE = 'display:flex;align-items:center;justify-content:space-between;flex:none;'
const DAY_NUMBER_STYLE =
  'display:inline-flex;align-items:center;justify-content:center;min-width:1.75em;height:1.75em;padding:0 var(--space-1);box-sizing:border-box;border-radius:999px;font-size:var(--font-sm);'
const CHIPS_STYLE =
  'display:flex;flex-direction:column;gap:var(--space-px);min-height:0;overflow:hidden;'
const CHIP_STYLE =
  'display:block;flex:none;min-width:0;text-overflow:ellipsis;padding:0 var(--space-1);border-inline-start:2px solid;border-radius:var(--radius-xs);font-size:var(--font-xs);line-height:1.5;text-align:start;white-space:nowrap;overflow:hidden;color:var(--text);'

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
      ${c.view === 'month'
        ? // A separate template, so the wider month split applies on every switch.
          html`<nuxy-two-panel min-scale="1/4" default-position="2/3">
            <div slot="left" style=${MONTH_PANEL_STYLE}>${this.renderMonth()}</div>
            <div slot="right">${this.renderRight()}</div>
          </nuxy-two-panel>`
        : html`<nuxy-two-panel min-scale="1/4" default-position="2/5">
            <div slot="left">${this.renderAgenda()}</div>
            <div slot="right">${this.renderRight()}</div>
          </nuxy-two-panel>`}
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
    onClick: () => void,
    meta?: string
  ): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const color = safeColor(e.color)
    const time = meta ?? formatEventTime(e, c.locale, c.dayLabels)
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
    const cells = buildGrid(year, month, weekStart, true)
    const byDay = c.monthEvents
    const today = c.state.now
    // List focus rule: the day is highlighted only once ↓ moved focus into the grid.
    const activeIndex = !c.hasFocus
      ? -1
      : cells.findIndex((cell) => cell.monthOffset === 0 && cell.day === day.getDate())
    return html`
      <div style=${MONTH_HEADER_STYLE}>
        <nuxy-heading size="sm">${formatMonthTitle(day, c.locale)}</nuxy-heading>
        <nuxy-text size="xs" variant="muted">${c.summary}</nuxy-text>
      </div>
      <nuxy-grid cols="7" gap="2" active-index=${activeIndex} style=${MONTH_GRID_STYLE}>
        ${weekdayLabels(weekStart, c.locale).map(
          (w) =>
            html`<nuxy-text size="xs" variant="muted" aria-hidden="true" style=${WEEKDAY_STYLE}
              >${w}</nuxy-text
            >`
        )}
        ${cells.map((cell, i) => {
          const date = gridCellDate(year, month, cell)
          return this.renderDayCell(
            date,
            cell.monthOffset === 0,
            i === activeIndex,
            sameDay(date, today),
            byDay.get(dayKey(date)) ?? []
          )
        })}
      </nuxy-grid>
    `
  }

  private renderDayCell(
    date: Date,
    inMonth: boolean,
    active: boolean,
    isToday: boolean,
    events: CalendarEvent[]
  ): TemplateResult {
    const c = this.controller!
    const t = c.t.t
    const shown = events.slice(0, MAX_CHIPS)
    const hidden = events.length - shown.length
    const numberStyle = isToday
      ? `${DAY_NUMBER_STYLE}background:var(--accent);color:var(--text-on-accent);font-weight:var(--font-semibold);`
      : `${DAY_NUMBER_STYLE}color:${inMonth ? 'var(--text)' : 'var(--text-muted)'};`
    return html`
      <nuxy-grid-item
        align="start"
        ?active=${active}
        aria-label=${formatLongDate(date, c.locale)}
        @click=${() => c.selectDay(date)}
      >
        <div style=${CELL_HEAD_STYLE}>
          <span style=${numberStyle}>${date.getDate()}</span>
          ${hidden > 0
            ? html`<nuxy-text size="xs" variant="muted"
                >${t('month.more', { count: hidden })}</nuxy-text
              >`
            : nothing}
        </div>
        <div style=${`${CHIPS_STYLE}${inMonth ? '' : 'opacity:0.5;'}`}>
          ${shown.map((e) => this.renderChip(e))}
        </div>
      </nuxy-grid-item>
    `
  }

  private renderChip(e: CalendarEvent): TemplateResult {
    const color = safeColor(e.color) ?? 'var(--accent)'
    // All-day events read as a tinted bar; timed ones as a coloured edge only.
    const tint = e.allDay ? `background:color-mix(in srgb, ${color} 18%, transparent);` : ''
    return html`
      <div style=${`${CHIP_STYLE}border-inline-start-color:${color};${tint}`}>
        ${e.summary || this.controller!.t.t('detail.untitled')}
      </div>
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
    const day = c.selectedDay
    const label = dayLabel(day, now, c.locale, c.dayLabels)
    const relative = relativeDays(day, now, c.locale)
    // Today/Tomorrow/Yesterday headings get the full date; others say how far away they are.
    const sub = relative
      ? day.getFullYear() === new Date(now).getFullYear()
        ? relative
        : `${relative} · ${day.getFullYear()}`
      : formatLongDate(day, c.locale)
    const upcoming = events.length === 0 ? c.upcoming : []
    return html`
      <nuxy-card-body style="flex:none;">
        <nuxy-heading size="sm">${label}</nuxy-heading>
        <nuxy-text size="xs" variant="muted">${sub}</nuxy-text>
      </nuxy-card-body>
      ${events.length === 0
        ? html`<nuxy-card-body style="flex:none;padding-top:0;">
            <nuxy-text size="sm" variant="muted">${t('empty.day')}</nuxy-text>
          </nuxy-card-body>`
        : html`<nuxy-list active-index=${dayFocus ? dayIndex : -1}>
            ${events.map((e, i) =>
              this.renderEventRow(e, dayFocus && i === dayIndex, false, () => {})
            )}
          </nuxy-list>`}
      ${upcoming.length
        ? html`<nuxy-section-header label=${t('upcoming')}></nuxy-section-header>
            <nuxy-list active-index="-1">
              ${upcoming.map((e) =>
                this.renderEventRow(
                  e,
                  false,
                  false,
                  () => c.selectDay(new Date(e.startMs)),
                  `${dayLabel(e.startMs, now, c.locale, c.dayLabels)} · ${formatEventTime(e, c.locale, c.dayLabels)}`
                )
              )}
            </nuxy-list>`
        : nothing}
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
