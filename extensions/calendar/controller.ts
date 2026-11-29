// cspell:words prefs rrule rrggbb gobject caldav neighbour colours colour freqs
import type { ShellAction } from '@nuxyorg/core'
import {
  applyToken,
  hasToken,
  logCaughtError,
  removeToken,
  setToken,
  valueToken,
  waitForKeyRelease,
} from '@nuxyorg/core'
import { BaseExtensionController, setToolSearchPlaceholder } from '@nuxyorg/extension-sdk'
import { pairedKeyAction } from '../ui-default/src/hooks/paired-key-action.ts'
import {
  OMNIBAR_INDEX,
  clampListFocus,
  moveListFocus,
  syncOmniBarFocus,
} from '../ui-default/src/hooks/list-focus.ts'
import type { CalendarPrefs } from './backend.ts'
import type {
  CalendarEvent,
  CalendarSource,
  CalendarView,
  EdsErrorCode,
  EventDraft,
  ListResult,
  RawEvent,
  RecurrenceScope,
} from './types.ts'
import { EDS_PACKAGES } from './utils/eds.ts'
import { parseDraft } from './utils/draft.ts'
import {
  eventsByDay,
  eventsInRange,
  eventsOnDay,
  filterByText,
  groupByDay,
  normalizeEvents,
  upcomingEvents,
  type DayGroup,
} from './utils/events.ts'
import { dayLabel, type DayLabels } from './utils/format.ts'
import {
  FORM_FIELDS,
  REMINDER_OPTIONS,
  cycleOption,
  fieldKind,
  formFromDraft,
  formFromEvent,
  nextField,
  prevField,
  resolveForm,
  toEventInput,
  typeAhead,
  type FormField,
  type FormValues,
  type ResolvedForm,
} from './utils/form.ts'
import { addMonths, dayKey, monthKey, shiftDays, startOfDay, startOfMonth } from './utils/grid.ts'
import { EXT_ID, invoke, parseError } from './utils/ipc.ts'
import {
  canChangeMonth,
  canClearSelection,
  canCycleOption,
  canDelete,
  canDeleteFromMenu,
  canEditCurrent,
  canEnterDay,
  canLeaveDay,
  canNavigateGrid,
  canNavigateRows,
  canSelectAll,
  canSelectAllFromMenu,
  canToggleField,
  canToggleRow,
  type CalendarMode,
  type KeyState,
} from './utils/keys.ts'
import {
  RANGES,
  TOKEN_SPEC,
  VIEWS,
  agendaRange,
  matchesCalendar,
  parseCalendarQuery,
  type CalendarQuery,
} from './utils/query.ts'

/** Live clock tick while the tool is open ("Today", next-event boundaries). */
export const TICK_MS = 60_000
export const UPCOMING_LIMIT = 5
export const UPCOMING_DAYS = 30
/** Upper bound for waiting on the Delete keyup after a hold. */
export const KEY_RELEASE_TIMEOUT_MS = 3000

const DEFAULT_PREFS: CalendarPrefs = {
  weekStart: 1,
  defaultDuration: 60,
  defaultReminder: 15,
  defaultCalendar: '',
}

interface MonthEntry {
  status: 'loading' | 'ready' | 'error'
  events: RawEvent[]
  generation: number
}

export interface FormState {
  mode: 'create' | 'edit'
  values: FormValues
  focus: number
  /** Event being edited. */
  target: CalendarEvent | null
}

export interface ConfirmState {
  action: 'delete' | 'update'
  /** 0 = only this occurrence, 1 = the whole series. */
  index: number
  events: CalendarEvent[]
}

export interface CalendarState {
  query: string
  now: number
  prefs: CalendarPrefs
  sources: CalendarSource[]
  /** Bumped whenever the month cache changes (drives re-render / memo keys). */
  dataVersion: number
  loading: boolean
  error: { code: EdsErrorCode; message: string } | null
  /** Agenda: `-1` = the omnibar has focus and no row is selected (list focus rule). */
  selectedIndex: number
  /** Month view: ArrowDown moved focus from the omnibar into the day grid. */
  gridFocused: boolean
  checked: string[]
  /** Month view: selected day (local midnight, ms). */
  selectedDay: number
  dayFocus: boolean
  dayIndex: number
  form: FormState | null
  confirm: ConfirmState | null
  saving: boolean
}

export class CalendarController extends BaseExtensionController<CalendarState> {
  private months = new Map<string, MonthEntry>()
  private generation = 0
  private tick: ReturnType<typeof setInterval> | null = null
  /** List query to restore when the form closes (the omnibar edits form fields meanwhile). */
  private queryBeforeForm = ''
  private eventsMemo: { version: number; events: CalendarEvent[] } | null = null

  constructor(onUpdate: () => void) {
    const now = Date.now()
    super(
      EXT_ID,
      {
        query: '',
        now,
        prefs: DEFAULT_PREFS,
        sources: [],
        dataVersion: 0,
        loading: false,
        error: null,
        selectedIndex: OMNIBAR_INDEX,
        gridFocused: false,
        checked: [],
        selectedDay: startOfDay(now).getTime(),
        dayFocus: false,
        dayIndex: 0,
        form: null,
        confirm: null,
        saving: false,
      },
      onUpdate
    )
  }

  connect(): void {
    this.syncSearchPlaceholder()
    window.core?.shell?.registerShellActions(() => this.getKeyActions())
    this.cleanups.push(() => window.core?.shell?.registerShellActions(null))
    this.tick = setInterval(() => this.store.setState({ now: Date.now() }), TICK_MS)
    this.ensureLoaded()
    void this.loadPrefsAndDraft()
  }

  disconnect(): void {
    if (this.tick) clearInterval(this.tick)
    this.tick = null
    this.generation++
    this.cleanups.forEach((fn) => fn())
    this.cleanups = []
    this.t.destroy()
  }

  syncSearchPlaceholder(): void {
    setToolSearchPlaceholder(
      this.t.t,
      this.state.form ? 'search.formPlaceholder' : 'search.placeholder'
    )
  }

  get locale(): string {
    return this.t.locale || 'en'
  }

  get dayLabels(): DayLabels {
    const t = this.t.t
    return {
      today: t('day.today'),
      tomorrow: t('day.tomorrow'),
      yesterday: t('day.yesterday'),
      allDay: t('day.allDay'),
    }
  }

  // ── Derived data ────────────────────────────────────────────────────────────

  get parsed(): CalendarQuery {
    return parseCalendarQuery(this.state.query, this.state.now)
  }

  get view(): CalendarView {
    return this.parsed.view
  }

  get mode(): CalendarMode {
    if (this.state.confirm) return 'confirm'
    if (this.state.form) return 'form'
    if (this.state.error && this.allEvents.length === 0) return 'error'
    return 'list'
  }

  /** Every loaded event (all months), normalized once per data version. */
  get allEvents(): CalendarEvent[] {
    const version = this.state.dataVersion
    if (this.eventsMemo?.version === version) return this.eventsMemo.events
    const raw = [...this.months.values()].flatMap((m) => m.events)
    const events = normalizeEvents(raw, this.state.sources)
    this.eventsMemo = { version, events }
    return events
  }

  /** Events passing the `@calendar:` filter and the free text. */
  get filteredEvents(): CalendarEvent[] {
    const q = this.parsed
    const byCalendar = this.allEvents.filter((e) =>
      matchesCalendar(q.calendar, { uid: e.source, name: e.calendarName })
    )
    return filterByText(byCalendar, q.text)
  }

  get agendaRange(): { from: Date; to: Date } {
    return agendaRange(this.parsed, this.state.now)
  }

  get groups(): DayGroup[] {
    const { from, to } = this.agendaRange
    return groupByDay(eventsInRange(this.filteredEvents, from.getTime(), to.getTime()), from)
  }

  get rows(): CalendarEvent[] {
    return this.groups.flatMap((g) => g.events)
  }

  /** Month view: the anchor day (a jumped-to date wins over the cursor). */
  get selectedDay(): Date {
    return new Date(this.state.selectedDay)
  }

  get dayEvents(): CalendarEvent[] {
    return eventsOnDay(this.filteredEvents, this.selectedDay)
  }

  /** Month grid: events per day across the loaded months (previous → next). */
  get monthEvents(): Map<string, CalendarEvent[]> {
    const m = startOfMonth(this.selectedDay)
    return eventsByDay(this.filteredEvents, addMonths(m, -1), addMonths(m, 2))
  }

  /** Month view: events overlapping the selected day's month (the header count). */
  get monthEventCount(): number {
    const m = startOfMonth(this.selectedDay)
    return eventsInRange(this.filteredEvents, m.getTime(), addMonths(m, 1).getTime()).length
  }

  /** Month view: what comes after the selected day (shown beside an empty day). */
  get upcoming(): CalendarEvent[] {
    return upcomingEvents(this.filteredEvents, this.selectedDay, UPCOMING_LIMIT, UPCOMING_DAYS)
  }

  /** The event Enter/Delete act on. */
  get current(): CalendarEvent | null {
    if (this.view === 'agenda') return this.rows[this.state.selectedIndex] ?? null
    return this.state.dayFocus ? (this.dayEvents[this.state.dayIndex] ?? null) : null
  }

  get checkedEvents(): CalendarEvent[] {
    const set = new Set(this.state.checked)
    return this.allEvents.filter((e) => set.has(e.key))
  }

  /** Checked rows, else the current one. */
  get targets(): CalendarEvent[] {
    if (this.state.checked.length) return this.checkedEvents
    return this.current ? [this.current] : []
  }

  get deletable(): CalendarEvent[] {
    return this.targets.filter((e) => !e.readonly)
  }

  get writableSources(): CalendarSource[] {
    return this.state.sources.filter((s) => !s.readonly)
  }

  get isLoading(): boolean {
    return this.state.loading
  }

  /** "12 events · 2 selected". */
  get summary(): string {
    const t = this.t.t
    const count = this.view === 'agenda' ? this.rows.length : this.monthEventCount
    const parts = [t('summary.events', { count }, count)]
    if (this.state.checked.length)
      parts.push(t('summary.selected', { count: this.state.checked.length }))
    return parts.join(' · ')
  }

  /** Keyboard focus is in the list / grid, not the omnibar (the omnibar is disabled). */
  get hasFocus(): boolean {
    const s = this.state
    return this.view === 'agenda' ? s.selectedIndex >= 0 : s.gridFocused || s.dayFocus
  }

  /** Month view: move focus between the omnibar and the day grid. */
  private setGridFocused(focused: boolean): void {
    if (focused === this.state.gridFocused) return
    window.core?.shell?.controlOmniBar?.(focused ? 'hide' : 'show')
    this.store.setState({ gridFocused: focused })
  }

  keyState(): KeyState {
    const s = this.state
    const rowCount = this.view === 'agenda' ? this.rows.length : this.dayEvents.length
    const current = this.current
    return {
      mode: this.mode,
      view: this.view,
      text: this.parsed.text,
      listFocused: this.hasFocus,
      dayFocus: s.dayFocus,
      rowCount,
      currentWritable: Boolean(current && !current.readonly),
      checkedCount: s.checked.length,
      deletableCount: this.deletable.length,
      formFocus: s.form?.focus ?? 0,
    }
  }

  isChecked(key: string): boolean {
    return this.state.checked.includes(key)
  }

  sourceName(uid: string): string {
    return this.state.sources.find((s) => s.uid === uid)?.name ?? uid
  }

  /** Live form preview (resolved start/end or the first error). */
  get formPreview(): ResolvedForm | null {
    const form = this.state.form
    return form ? resolveForm(form.values, this.state.now) : null
  }

  // ── Loading (month cache) ───────────────────────────────────────────────────

  /** Months the current view needs. */
  private neededMonths(): Date[] {
    if (this.view === 'month') {
      const m = startOfMonth(this.selectedDay)
      return [addMonths(m, -1), m, addMonths(m, 1)]
    }
    const { from, to } = this.agendaRange
    const out: Date[] = []
    for (let m = startOfMonth(from); m < to; m = addMonths(m, 1)) out.push(m)
    return out
  }

  /** Fetches every needed month that is not cached (or is stale after a refresh). */
  private ensureLoaded(force = false): void {
    for (const month of this.neededMonths()) {
      const key = monthKey(month)
      const entry = this.months.get(key)
      if (!force && entry && entry.status !== 'error') continue
      if (entry?.status === 'loading' && !force) continue
      void this.loadMonth(month, entry?.events ?? [])
    }
  }

  private async loadMonth(month: Date, stale: RawEvent[]): Promise<void> {
    const key = monthKey(month)
    const generation = ++this.generation
    // Stale events stay on screen while the month reloads.
    this.months.set(key, { status: 'loading', events: stale, generation })
    this.syncLoading()
    try {
      const res = await invoke<ListResult>('list', {
        from: month.toISOString(),
        to: addMonths(month, 1).toISOString(),
      })
      if (this.months.get(key)?.generation !== generation) return
      this.months.set(key, { status: 'ready', events: res.events, generation })
      this.store.setState({
        sources: res.sources.length ? res.sources : this.state.sources,
        error: null,
        dataVersion: this.state.dataVersion + 1,
      })
      this.fillDefaultCalendar()
    } catch (err) {
      if (this.months.get(key)?.generation !== generation) return
      this.months.set(key, { status: 'error', events: stale, generation })
      this.store.setState({ error: parseError(err), dataVersion: this.state.dataVersion + 1 })
    }
    this.syncLoading()
    this.afterRowsChanged()
  }

  private syncLoading(): void {
    const loading = [...this.months.values()].some((m) => m.status === 'loading')
    if (loading !== this.state.loading) this.store.setState({ loading })
  }

  /** Ctrl+R: re-read everything (stale data stays visible, late answers are dropped). */
  refresh(): void {
    this.ensureLoaded(true)
    for (const [key, entry] of this.months) {
      if (entry.status !== 'loading') this.months.delete(key)
    }
    void invoke('refresh').catch(() => {})
  }

  private async loadPrefsAndDraft(): Promise<void> {
    try {
      const prefs = await invoke<CalendarPrefs>('prefs')
      this.store.setState({ prefs: { ...DEFAULT_PREFS, ...prefs } })
    } catch (err) {
      logCaughtError(EXT_ID, err, 'prefs')
    }
    try {
      const draft = await invoke<EventDraft | null>('takeDraft')
      if (draft) this.openCreateForm(draft)
    } catch (err) {
      logCaughtError(EXT_ID, err, 'takeDraft')
    }
  }

  private afterRowsChanged(): void {
    const rows = this.view === 'agenda' ? this.rows.length : this.dayEvents.length
    const max = Math.max(0, rows - 1)
    if (this.view === 'agenda') {
      const { selectedIndex } = this.state
      const next = clampListFocus(selectedIndex, rows)
      if (next !== selectedIndex) this.store.setState({ selectedIndex: next })
    }
    if (this.view === 'month' && this.state.dayIndex > max) this.store.setState({ dayIndex: max })
    window.core?.shell?.refreshShellActions()
  }

  // ── Query ───────────────────────────────────────────────────────────────────

  setQuery(query: string): void {
    if (this.state.form) {
      this.setFormText(query)
      return
    }
    if (query === this.state.query) return
    const prevView = this.view
    // Typing returns focus to the omnibar: nothing stays selected.
    if (this.hasFocus) window.core?.shell?.controlOmniBar?.('show')
    this.store.setState({
      query,
      selectedIndex: OMNIBAR_INDEX,
      gridFocused: false,
      dayFocus: false,
    })
    const q = this.parsed
    if (q.view === 'month' && (q.jump || prevView !== 'month')) {
      this.store.setState({
        selectedDay: startOfDay(q.jump ?? this.state.selectedDay).getTime(),
        dayFocus: false,
        dayIndex: 0,
      })
    }
    this.ensureLoaded()
    window.core?.shell?.refreshShellActions()
  }

  private setOmniBar(value: string): void {
    window.core?.shell?.controlOmniBar?.({ type: 'set', value })
  }

  // ── Agenda selection ────────────────────────────────────────────────────────

  setSelectedIndex(index: number | ((prev: number) => number)): void {
    const prev = this.state.selectedIndex
    const raw = typeof index === 'function' ? index(prev) : index
    const next = Math.min(Math.max(raw, OMNIBAR_INDEX), this.rows.length - 1)
    syncOmniBarFocus(prev, next)
    this.store.setState({ selectedIndex: next })
    window.core?.shell?.refreshShellActions()
  }

  /** Agenda ↑↓: ↓ from the omnibar selects the first row, ↑ on it gives focus back. */
  moveRow(delta: number): void {
    const prev = this.state.selectedIndex
    this.store.setState({ selectedIndex: moveListFocus(prev, delta, this.rows.length) })
    window.core?.shell?.refreshShellActions()
  }

  /** Month grid ↑↓: ↓ from the omnibar focuses the grid; ↑ on its first week leaves it. */
  moveWeek(delta: 1 | -1): void {
    if (!this.state.gridFocused) {
      if (delta > 0) this.setGridFocused(true)
      window.core?.shell?.refreshShellActions()
      return
    }
    const target = shiftDays(this.selectedDay, delta * 7)
    if (delta < 0 && target.getMonth() !== this.selectedDay.getMonth()) {
      this.setGridFocused(false)
      window.core?.shell?.refreshShellActions()
      return
    }
    this.moveDay(delta * 7)
  }

  private setChecked(keys: string[]): void {
    this.store.setState({ checked: keys })
    window.core?.shell?.refreshShellActions()
  }

  toggleChecked(e: CalendarEvent): void {
    this.setChecked(
      this.isChecked(e.key)
        ? this.state.checked.filter((k) => k !== e.key)
        : [...this.state.checked, e.key]
    )
  }

  private toggleCurrent(): void {
    const e = this.current
    if (!e) return
    this.toggleChecked(e)
    this.setSelectedIndex((i) => i + 1)
  }

  toggleAll(): void {
    const keys = this.rows.map((r) => r.key)
    const all = keys.length > 0 && keys.every((k) => this.isChecked(k))
    this.setChecked(
      all
        ? this.state.checked.filter((k) => !keys.includes(k))
        : [...new Set([...this.state.checked, ...keys])]
    )
  }

  clearChecked(): void {
    this.setChecked([])
  }

  // ── Month navigation ────────────────────────────────────────────────────────

  moveDay(delta: number): void {
    const day = shiftDays(this.selectedDay, delta)
    this.selectDay(day)
  }

  moveMonth(delta: number): void {
    this.selectDay(addMonths(this.selectedDay, delta))
  }

  selectDay(day: Date): void {
    this.store.setState({
      selectedDay: startOfDay(day).getTime(),
      dayFocus: false,
      dayIndex: 0,
    })
    this.ensureLoaded()
    window.core?.shell?.refreshShellActions()
  }

  private setDayIndex(delta: number): void {
    const max = Math.max(0, this.dayEvents.length - 1)
    this.store.setState({ dayIndex: Math.min(Math.max(this.state.dayIndex + delta, 0), max) })
    window.core?.shell?.refreshShellActions()
  }

  private setDayFocus(on: boolean): void {
    this.store.setState({ dayFocus: on, dayIndex: 0 })
    window.core?.shell?.refreshShellActions()
  }

  // ── Form ────────────────────────────────────────────────────────────────────

  /** Default calendar uid: the setting (name or uid) if writable, else the first writable one. */
  defaultCalendar(): string {
    const pref = this.state.prefs.defaultCalendar
    const writable = this.writableSources
    const hit = pref ? writable.find((s) => matchesCalendar(pref, s)) : undefined
    return (hit ?? writable[0])?.uid ?? ''
  }

  private fillDefaultCalendar(): void {
    const form = this.state.form
    if (form && form.mode === 'create' && !form.values.calendar) {
      this.updateForm({ values: { ...form.values, calendar: this.defaultCalendar() } })
    }
  }

  openCreateForm(draft?: EventDraft): void {
    const now = this.state.now
    let d = draft
    if (!d) {
      d =
        parseDraft(this.state.query, now, {
          defaultDurationMs: this.state.prefs.defaultDuration * 60_000,
        }) ?? undefined
    }
    if (!d) {
      const base =
        this.view === 'month'
          ? new Date(this.state.selectedDay + 9 * 3_600_000)
          : new Date(Math.ceil((now + 1) / 3_600_000) * 3_600_000)
      d = {
        title: this.parsed.text,
        start: base.getTime(),
        end: base.getTime() + this.state.prefs.defaultDuration * 60_000,
        allDay: false,
      }
    }
    const values = formFromDraft(d, {
      calendar: this.defaultCalendar(),
      reminder: this.state.prefs.defaultReminder,
    })
    this.openForm({ mode: 'create', values, focus: 0, target: null })
  }

  openEditForm(e: CalendarEvent | null = this.current): void {
    if (!e || e.readonly) return
    this.openForm({ mode: 'edit', values: formFromEvent(e), focus: 0, target: e })
  }

  private openForm(form: FormState): void {
    if (!this.state.form) this.queryBeforeForm = this.state.query
    this.store.setState({ form, confirm: null })
    // The form's fields live in the omnibar (syncOmniBarToField hides it on toggles).
    window.core?.shell?.controlOmniBar?.('show')
    this.syncSearchPlaceholder()
    this.syncOmniBarToField()
    window.core?.shell?.refreshShellActions()
  }

  closeForm(): void {
    if (!this.state.form) return
    this.store.setState({ form: null })
    this.syncSearchPlaceholder()
    this.setOmniBar(this.queryBeforeForm)
    // Back where the form came from: the list keeps focus if it had it.
    window.core?.shell?.controlOmniBar?.(this.hasFocus ? 'hide' : 'show')
    window.core?.shell?.refreshShellActions()
  }

  get formField(): FormField | null {
    const form = this.state.form
    return form ? FORM_FIELDS[form.focus] : null
  }

  private updateForm(patch: Partial<FormState>): void {
    const form = this.state.form
    if (!form) return
    this.store.setState({ form: { ...form, ...patch } })
    window.core?.shell?.refreshShellActions()
  }

  /** The omnibar shows the focused text field's value (empty for toggles/selects). */
  private syncOmniBarToField(): void {
    const form = this.state.form
    const field = this.formField
    if (!form || !field) return
    const kind = fieldKind(field)
    const value = kind === 'text' ? String(form.values[field] ?? '') : ''
    this.setOmniBar(value)
    // A toggle takes no text: focus leaves the omnibar so Space reaches it.
    window.core?.shell?.controlOmniBar?.(kind === 'toggle' ? 'hide' : 'show')
  }

  focusField(index: number): void {
    if (!this.state.form) return
    this.updateForm({ focus: index })
    this.syncOmniBarToField()
  }

  private setFormText(text: string): void {
    const form = this.state.form
    const field = this.formField
    if (!form || !field) return
    const kind = fieldKind(field)
    if (kind === 'text') {
      if (form.values[field] === text) return
      this.updateForm({ values: { ...form.values, [field]: text } })
    } else if (kind === 'select' && text.trim()) {
      const hit = typeAhead(this.optionsFor(field), text)
      if (hit !== null) this.setSelectValue(field, hit)
    }
  }

  /** Options of a select field (value as string). */
  optionsFor(field: FormField): Array<{ value: string; label: string }> {
    const t = this.t.t
    if (field === 'calendar') {
      const form = this.state.form
      const sources =
        form?.mode === 'edit'
          ? this.state.sources.filter((s) => s.uid === form.values.calendar)
          : this.writableSources
      return sources.map((s) => ({ value: s.uid, label: s.name }))
    }
    if (field === 'reminder') {
      return REMINDER_OPTIONS.map((m) => ({
        value: String(m),
        label: m === 0 ? t('form.reminderNone') : t('form.reminderBefore', { count: m }, m),
      }))
    }
    return []
  }

  private setSelectValue(field: FormField, value: string): void {
    const form = this.state.form
    if (!form) return
    const next = field === 'reminder' ? Number(value) : value
    this.updateForm({ values: { ...form.values, [field]: next } })
  }

  cycleField(delta: number): void {
    const form = this.state.form
    const field = this.formField
    if (!form || !field) return
    const options = this.optionsFor(field).map((o) => o.value)
    if (!options.length) return
    const current = String(form.values[field])
    this.setSelectValue(field, cycleOption(options, current, delta))
  }

  toggleAllDay(): void {
    const form = this.state.form
    if (!form) return
    const allDay = !form.values.allDay
    const resolved = resolveForm(form.values, this.state.now)
    let { start, end } = form.values
    if (resolved.ok) {
      // Keep the day, switch the representation (date ↔ date + time).
      const draft = formFromDraft(
        {
          title: form.values.title,
          start: allDay
            ? startOfDay(resolved.start).getTime()
            : startOfDay(resolved.start).getTime() + 9 * 3_600_000,
          end: allDay
            ? shiftDays(resolved.start, 1).getTime()
            : startOfDay(resolved.start).getTime() +
              9 * 3_600_000 +
              this.state.prefs.defaultDuration * 60_000,
          allDay,
        },
        { calendar: form.values.calendar, reminder: form.values.reminder }
      )
      start = draft.start
      end = draft.end
    }
    this.updateForm({ values: { ...form.values, allDay, start, end } })
  }

  /** Enter / Ctrl+Enter. */
  async saveForm(): Promise<void> {
    const form = this.state.form
    if (!form || this.state.saving) return
    const resolved = resolveForm(form.values, this.state.now)
    if (!resolved.ok) {
      window.UI?.toast?.(this.t.t(`form.errors.${resolved.error}`), { type: 'error' })
      const field = resolved.error === 'endBeforeStart' ? 'end' : resolved.error
      this.focusField(FORM_FIELDS.indexOf(field))
      return
    }
    const input = toEventInput(form.values, resolved)
    const target = form.target
    if (form.mode === 'edit' && target?.recurring && target.rid) {
      this.store.setState({ confirm: { action: 'update', index: 0, events: [target] } })
      window.core?.shell?.refreshShellActions()
      return
    }
    await this.write(async () => {
      if (form.mode === 'create') {
        await invoke('create', input)
        return this.t.t('toast.created', { title: input.summary })
      }
      await invoke('update', { ...input, uid: target!.uid, rid: target!.rid, mode: 'all' })
      return this.t.t('toast.updated', { title: input.summary })
    })
  }

  // ── Delete / move / confirm ─────────────────────────────────────────────────

  /** Hold Delete (after keyup): asks this/all for recurring events, else deletes. */
  requestDelete(): void {
    const events = this.deletable
    if (!events.length) return
    if (events.some((e) => e.recurring && e.rid)) {
      this.store.setState({ confirm: { action: 'delete', index: 0, events } })
      window.core?.shell?.refreshShellActions()
      return
    }
    void this.performDelete(events, 'all')
  }

  async performDelete(events: CalendarEvent[], scope: RecurrenceScope): Promise<void> {
    await this.write(async () => {
      const seen = new Set<string>()
      for (const e of events) {
        const mode: RecurrenceScope = e.recurring && e.rid ? scope : 'all'
        const id = mode === 'all' ? `${e.source}|${e.uid}` : e.key
        if (seen.has(id)) continue
        seen.add(id)
        await invoke('delete', { source: e.source, uid: e.uid, rid: e.rid, mode })
      }
      this.store.setState({ checked: [] })
      return this.t.t('toast.deleted', { count: seen.size }, seen.size)
    })
  }

  async moveTo(target: string): Promise<void> {
    const events = this.targets.filter((e) => !e.readonly && e.source !== target)
    if (!events.length) return
    await this.write(async () => {
      const seen = new Set<string>()
      for (const e of events) {
        const id = `${e.source}|${e.uid}`
        if (seen.has(id)) continue
        seen.add(id)
        await invoke('move', { source: e.source, uid: e.uid, target })
      }
      this.store.setState({ checked: [] })
      return this.t.t(
        'toast.moved',
        { count: seen.size, calendar: this.sourceName(target) },
        seen.size
      )
    })
  }

  moveConfirm(delta: number): void {
    const c = this.state.confirm
    if (!c) return
    this.store.setState({ confirm: { ...c, index: Math.min(Math.max(c.index + delta, 0), 1) } })
  }

  cancelConfirm(): void {
    if (!this.state.confirm) return
    this.store.setState({ confirm: null })
    window.core?.shell?.refreshShellActions()
  }

  async runConfirm(): Promise<void> {
    const c = this.state.confirm
    if (!c) return
    const scope: RecurrenceScope = c.index === 0 ? 'this' : 'all'
    this.store.setState({ confirm: null })
    if (c.action === 'delete') {
      await this.performDelete(c.events, scope)
      return
    }
    const form = this.state.form
    const target = c.events[0]
    if (!form || !target) return
    const resolved = resolveForm(form.values, this.state.now)
    if (!resolved.ok) return
    const input = toEventInput(form.values, resolved)
    // Where the edited occurrence started; the bridge shifts a whole series by the difference.
    const origStart = target.allDay
      ? dayKey(target.startMs)
      : new Date(target.startMs).toISOString()
    await this.write(async () => {
      await invoke('update', { ...input, uid: target.uid, rid: target.rid, mode: scope, origStart })
      return this.t.t('toast.updated', { title: input.summary })
    })
  }

  /** Runs a write, then closes the form, reloads and toasts. Errors keep the form open. */
  private async write(run: () => Promise<string>): Promise<void> {
    this.store.setState({ saving: true })
    try {
      const message = await run()
      this.store.setState({ saving: false })
      this.closeForm()
      this.refresh()
      window.UI?.toast?.(message, { type: 'success' })
    } catch (err) {
      this.store.setState({ saving: false })
      const { code, message } = parseError(err)
      logCaughtError(EXT_ID, err, 'write')
      const text = code === 'read-only' ? this.t.t('errors.readOnly') : message
      window.UI?.toast?.(text, { type: 'error' })
      this.refresh()
    }
    window.core?.shell?.refreshShellActions()
  }

  openMap(): void {
    const location = this.current?.location?.trim()
    if (!location) return
    invoke('openMap', { location }).catch((err) => logCaughtError(EXT_ID, err, 'openMap'))
  }

  /** Missing EDS: open the Package Manager prefilled with the packages. */
  installDeps(): void {
    window.core?.shell?.openTool?.('com.nuxy.packages', EDS_PACKAGES)
  }

  // ── Ctrl+K menu ─────────────────────────────────────────────────────────────

  private tokenAction(id: string, label: string, token: string, radio = false): ShellAction {
    const query = this.state.form ? this.queryBeforeForm : this.state.query
    const active = hasToken(query, token, TOKEN_SPEC)
    return {
      id,
      label: `${label} · ${token}`,
      checked: active,
      showInMenu: true,
      handler: () =>
        this.setOmniBar(
          radio ? setToken(query, token, TOKEN_SPEC) : applyToken(query, token, TOKEN_SPEC)
        ),
    }
  }

  private menuActions(): ShellAction[] {
    const t = this.t.t
    const inList = this.mode === 'list' || this.mode === 'error'
    if (!inList) return []
    const menus: ShellAction[] = [
      {
        id: 'calendar-view',
        label: t('menu.view'),
        section: 'filters',
        showInMenu: true,
        children: VIEWS.map((v) =>
          this.tokenAction(`calendar-view-${v}`, t(`menu.views.${v}`), `@view:${v}`, true)
        ),
      },
      {
        id: 'calendar-range',
        label: t('menu.range'),
        section: 'filters',
        showInMenu: true,
        children: RANGES.map((r) =>
          this.tokenAction(`calendar-range-${r}`, t(`menu.ranges.${r}`), `@${r}`)
        ),
      },
    ]
    if (this.state.sources.length > 1) {
      menus.push({
        id: 'calendar-calendars',
        label: t('menu.calendar'),
        section: 'filters',
        showInMenu: true,
        children: this.state.sources.map((s) =>
          this.tokenAction(`calendar-calendar-${s.uid}`, s.name, valueToken('calendar', s.name))
        ),
      })
    }
    const movable = this.targets.filter((e) => !e.readonly)
    const targets = this.writableSources
    if (movable.length && targets.length > 1) {
      menus.push({
        id: 'calendar-move',
        label: t('actions.moveTo', { count: movable.length }, movable.length),
        section: 'actions',
        showInMenu: true,
        children: targets.map((s) => ({
          id: `calendar-move-${s.uid}`,
          label: s.name,
          showInMenu: true,
          handler: () => void this.moveTo(s.uid),
        })),
      })
    }
    if (this.current?.location) {
      menus.push({
        id: 'calendar-map',
        key: 'm',
        modifiers: ['ctrl'],
        label: t('actions.openMap'),
        hint: ['⌃', 'M'],
        section: 'actions',
        showInMenu: true,
        activeOn: () => this.mode === 'list' && !this.state.form && !this.state.confirm,
        handler: () => this.openMap(),
      })
    }
    menus.push({
      id: 'calendar-clear-filters',
      label: t('menu.clear'),
      section: 'filters',
      showInMenu: hasAnyToken(this.state.query),
      handler: () => this.setOmniBar(removeToken(this.state.query, 'all', TOKEN_SPEC)),
    })
    return menus
  }

  // ── Keys ────────────────────────────────────────────────────────────────────

  getKeyActions(): ShellAction[] {
    const t = this.t.t
    const ks = () => this.keyState()
    const form = this.state.form
    const confirm = this.state.confirm
    const checked = this.state.checked.length
    const deleteCount = this.deletable.length

    const formActions: ShellAction[] = form
      ? [
          pairedKeyAction({
            id: 'calendar-form-field',
            label: t('actions.field'),
            allowRepeat: true,
            activeOn: () => this.mode === 'form',
            negative: () => this.focusField(prevField(this.state.form!.focus)),
            positive: () => this.focusField(nextField(this.state.form!.focus)),
          }),
          {
            id: 'calendar-form-next',
            key: 'Tab',
            label: '',
            allowRepeat: true,
            activeOn: () => this.mode === 'form',
            handler: () => this.focusField(nextField(this.state.form!.focus)),
          },
          {
            id: 'calendar-form-prev',
            key: 'Tab',
            modifiers: ['shift'],
            label: '',
            allowRepeat: true,
            activeOn: () => this.mode === 'form',
            handler: () => this.focusField(prevField(this.state.form!.focus)),
          },
          pairedKeyAction({
            id: 'calendar-form-cycle',
            label: t('actions.change'),
            axis: 'horizontal',
            activeOn: () => canCycleOption(ks()),
            negative: () => this.cycleField(-1),
            positive: () => this.cycleField(1),
          }),
          {
            id: 'calendar-form-toggle',
            key: ' ',
            label: t('actions.toggleAllDay'),
            hint: 'Space',
            activeOn: () => canToggleField(ks()),
            handler: () => this.toggleAllDay(),
          },
          {
            id: 'calendar-form-save',
            key: 'Enter',
            label: t('actions.save'),
            hint: '↵',
            activeOn: () => this.mode === 'form' && !this.state.saving,
            handler: () => void this.saveForm(),
          },
          {
            id: 'calendar-form-save-ctrl',
            key: 'Enter',
            modifiers: ['ctrl'],
            label: '',
            activeOn: () => this.mode === 'form' && !this.state.saving,
            handler: () => void this.saveForm(),
          },
          {
            id: 'calendar-form-cancel',
            key: 'Escape',
            label: t('actions.cancel'),
            breadcrumb: [form.mode === 'create' ? t('form.createTitle') : t('form.editTitle')],
            hint: 'Esc',
            activeOn: () => this.mode === 'form',
            handler: () => this.closeForm(),
          },
        ]
      : []

    const confirmActions: ShellAction[] = confirm
      ? [
          pairedKeyAction({
            id: 'calendar-confirm-nav',
            label: t('actions.choose'),
            activeOn: () => this.mode === 'confirm',
            negative: () => this.moveConfirm(-1),
            positive: () => this.moveConfirm(1),
          }),
          {
            id: 'calendar-confirm-run',
            key: 'Enter',
            label: t('actions.confirm'),
            hint: '↵',
            activeOn: () => this.mode === 'confirm',
            handler: () => void this.runConfirm(),
          },
          {
            id: 'calendar-confirm-cancel',
            key: 'Escape',
            label: t('actions.cancel'),
            breadcrumb: [
              confirm.action === 'delete' ? t('confirm.deleteCrumb') : t('form.editTitle'),
            ],
            hint: 'Esc',
            activeOn: () => this.mode === 'confirm',
            handler: () => this.cancelConfirm(),
          },
        ]
      : []

    const listActions: ShellAction[] = [
      pairedKeyAction({
        id: 'calendar-navigate',
        label: t('actions.navigate'),
        allowRepeat: true,
        activeOn: () => canNavigateRows(ks()),
        negative: () => (this.view === 'agenda' ? this.moveRow(-1) : this.setDayIndex(-1)),
        positive: () => (this.view === 'agenda' ? this.moveRow(1) : this.setDayIndex(1)),
      }),
      pairedKeyAction({
        id: 'calendar-grid-week',
        label: t('actions.moveDay'),
        hint: '↑↓←→',
        allowRepeat: true,
        activeOn: () => canNavigateGrid(ks(), false),
        negative: () => this.moveWeek(-1),
        positive: () => this.moveWeek(1),
      }),
      // Separate so ←→ stay with the omnibar caret until ↓ focuses the grid (no own footer chip).
      {
        id: 'calendar-grid-left',
        key: 'ArrowLeft',
        label: '',
        allowRepeat: true,
        activeOn: () => canNavigateGrid(ks(), true),
        handler: () => this.moveDay(-1),
      },
      {
        id: 'calendar-grid-right',
        key: 'ArrowRight',
        label: '',
        allowRepeat: true,
        activeOn: () => canNavigateGrid(ks(), true),
        handler: () => this.moveDay(1),
      },
      {
        id: 'calendar-prev-month',
        key: 'PageUp',
        label: t('actions.month'),
        hint: ['PgUp', 'PgDn'],
        allowRepeat: true,
        activeOn: () => canChangeMonth(ks()),
        handler: () => this.moveMonth(-1),
      },
      {
        id: 'calendar-next-month',
        key: 'PageDown',
        label: '',
        allowRepeat: true,
        activeOn: () => canChangeMonth(ks()),
        handler: () => this.moveMonth(1),
      },
      {
        id: 'calendar-enter-day',
        key: 'Enter',
        label: t('actions.openDay'),
        hint: '↵',
        activeOn: () => canEnterDay(ks()),
        handler: () => this.setDayFocus(true),
      },
      {
        id: 'calendar-edit',
        key: 'Enter',
        label: t('actions.edit'),
        hint: '↵',
        activeOn: () => canEditCurrent(ks()),
        handler: () => this.openEditForm(),
      },
      {
        id: 'calendar-toggle',
        key: ' ',
        label: t('actions.toggle'),
        hint: 'Space',
        activeOn: () => canToggleRow(ks()),
        handler: () => this.toggleCurrent(),
      },
      {
        id: 'calendar-select-all',
        key: 'a',
        modifiers: ['ctrl'],
        label: t('actions.selectAll'),
        section: 'actions',
        showInMenu: this.view === 'agenda' && this.rows.length > 0 && this.mode === 'list',
        activeOn: () => canSelectAll(ks()),
        menuActiveOn: () => canSelectAllFromMenu(ks()),
        handler: () => this.toggleAll(),
      },
      {
        id: 'calendar-delete',
        key: 'Delete',
        label: checked
          ? t('actions.deleteMany', { count: deleteCount }, deleteCount)
          : t('actions.delete'),
        hint: 'Del',
        trigger: 'hold',
        section: 'actions',
        showInMenu: deleteCount > 0 && this.mode === 'list',
        activeOn: () => canDelete(ks()),
        menuActiveOn: () => canDeleteFromMenu(ks()),
        // Act on keyup: a still-held Delete would auto-repeat into what comes next.
        handler: () => {
          void waitForKeyRelease('Delete', KEY_RELEASE_TIMEOUT_MS).then(() => this.requestDelete())
        },
      },
      {
        id: 'calendar-leave-day',
        key: 'Escape',
        label: t('actions.back'),
        breadcrumb: [dayLabel(this.selectedDay, this.state.now, this.locale, this.dayLabels)],
        hint: 'Esc',
        activeOn: () => canLeaveDay(ks()) && !canClearSelection(ks()),
        handler: () => this.setDayFocus(false),
      },
      {
        id: 'calendar-clear',
        key: 'Escape',
        label: t('actions.clearSelection'),
        breadcrumb: [t('summary.selected', { count: this.state.checked.length })],
        hint: 'Esc',
        activeOn: () => canClearSelection(ks()),
        handler: () => this.clearChecked(),
      },
      {
        id: 'calendar-install',
        key: 'Enter',
        label: t('actions.install'),
        hint: '↵',
        activeOn: () => this.mode === 'error' && this.state.error?.code === 'missing-deps',
        handler: () => this.installDeps(),
      },
      {
        id: 'calendar-refresh',
        key: 'r',
        modifiers: ['ctrl'],
        label: t('actions.refresh'),
        section: 'actions',
        showInMenu: !form && !confirm,
        activeOn: () => this.mode === 'list' || this.mode === 'error',
        handler: () => this.refresh(),
      },
    ]

    // New event leads the Ctrl+K palette: the palette keeps registration order.
    const newEvent: ShellAction = {
      id: 'calendar-new',
      label: t('actions.newEvent'),
      section: 'actions',
      showInMenu: this.writableSources.length > 0,
      activeOn: () => this.mode === 'list' || this.mode === 'error',
      handler: () => this.openCreateForm(),
    }
    return [newEvent, ...formActions, ...confirmActions, ...listActions, ...this.menuActions()]
  }
}

function hasAnyToken(query: string): boolean {
  return (
    removeToken(query, 'all', TOKEN_SPEC) !== query.trim().split(/\s+/).filter(Boolean).join(' ')
  )
}
