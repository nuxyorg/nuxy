// cspell:words prefs rrule rrggbb gobject caldav neighbour colours colour freqs yarın dişçi
/**
 * Event form state machine (ported from the React-era `calendar-create-form.ts`).
 *
 * The form has no inputs of its own: the focused text field is edited through
 * the omnibar, toggle/select fields with Space / ←→ (or type-ahead). Tab and
 * Shift+Tab move between fields (wrapping), Enter / Ctrl+Enter save.
 */
import { foldDiacritics, parseDuration, parseNaturalTime } from '@nuxyorg/core'
import type { CalendarEvent, EventDraft, EventInput } from '../types.ts'
import { DAY_MS, dayKey, shiftDays, startOfDay } from './grid.ts'

export const FORM_FIELDS = [
  'title',
  'start',
  'end',
  'allDay',
  'calendar',
  'location',
  'reminder',
  'description',
] as const
export type FormField = (typeof FORM_FIELDS)[number]
export type FieldKind = 'text' | 'toggle' | 'select'

/** Reminder offsets in minutes (0 = none). */
export const REMINDER_OPTIONS = [0, 5, 15, 30, 60] as const

export interface FormValues {
  title: string
  /** Natural-time text, e.g. `2026-11-11 14:00` or `yarın 9'da`. */
  start: string
  /** A duration (`1h`, `90dk`), a time/date, or blank for the default length. */
  end: string
  allDay: boolean
  /** Source uid. */
  calendar: string
  location: string
  reminder: number
  description: string
}

export type FormError = 'title' | 'start' | 'end' | 'endBeforeStart' | 'calendar'

export type ResolvedForm =
  | { ok: true; start: number; end: number; allDay: boolean }
  | { ok: false; error: FormError }

export function fieldKind(field: FormField): FieldKind {
  if (field === 'allDay') return 'toggle'
  if (field === 'calendar' || field === 'reminder') return 'select'
  return 'text'
}

export function isTextField(field: FormField): boolean {
  return fieldKind(field) === 'text'
}

export function nextField(index: number): number {
  return (index + 1) % FORM_FIELDS.length
}

export function prevField(index: number): number {
  return (index - 1 + FORM_FIELDS.length) % FORM_FIELDS.length
}

/** Next/previous option, wrapping; an unknown current value counts as index 0. */
export function cycleOption<T>(options: readonly T[], current: T, delta: number): T {
  const idx = Math.max(0, options.indexOf(current))
  return options[(idx + delta + options.length * 2) % options.length]
}

/** First option whose label starts with (else contains) `text`, folded. */
export function typeAhead(
  options: ReadonlyArray<{ value: string; label: string }>,
  text: string
): string | null {
  const q = foldDiacritics(text.trim())
  if (!q) return null
  const labels = options.map((o) => foldDiacritics(o.label))
  const idx = labels.findIndex((l) => l.startsWith(q))
  const hit = idx >= 0 ? idx : labels.findIndex((l) => l.includes(q))
  return hit >= 0 ? options[hit].value : null
}

export function resolveForm(values: FormValues, now: Date | number): ResolvedForm {
  if (!values.title.trim()) return { ok: false, error: 'title' }
  if (!values.calendar) return { ok: false, error: 'calendar' }
  const when = parseNaturalTime(values.start, { now: new Date(now) })
  if (!when || when.kind === 'duration' || when.rest) return { ok: false, error: 'start' }
  const allDay = values.allDay
  const start = allDay ? startOfDay(when.at).getTime() : when.at.getTime()

  const endText = values.end.trim()
  let end: number
  if (!endText) {
    end = allDay ? shiftDays(start, 1).getTime() : start + 3_600_000
  } else {
    const duration = parseDuration(endText)
    if (duration !== null) {
      end = allDay
        ? shiftDays(start, Math.max(1, Math.round(duration / DAY_MS))).getTime()
        : start + duration
    } else {
      const m = parseNaturalTime(endText, {
        now: startOfDay(start),
        rollPastTimes: false,
        ambiguousHours: 'as-is',
      })
      if (!m || m.kind === 'duration' || m.rest) return { ok: false, error: 'end' }
      end = allDay ? shiftDays(m.at, 1).getTime() : m.at.getTime()
    }
  }
  if (end <= start) return { ok: false, error: 'endBeforeStart' }
  return { ok: true, start, end, allDay }
}

export function canSave(values: FormValues, now: Date | number): boolean {
  return resolveForm(values, now).ok
}

const pad = (n: number): string => String(n).padStart(2, '0')

/** Canonical, re-parseable start text: `YYYY-MM-DD HH:MM` (or `YYYY-MM-DD`). */
export function dateInput(ms: number, allDay: boolean): string {
  const d = new Date(ms)
  return allDay ? dayKey(d) : `${dayKey(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** Canonical duration text: `2d`, `1h30m`, `45m`. */
export function durationInput(ms: number, allDay: boolean): string {
  if (allDay) return `${Math.max(1, Math.round(ms / DAY_MS))}d`
  const minutes = Math.max(1, Math.round(ms / 60_000))
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (!h) return `${m}m`
  return m ? `${h}h${m}m` : `${h}h`
}

export function formFromDraft(
  draft: EventDraft,
  defaults: { calendar: string; reminder: number }
): FormValues {
  return {
    title: draft.title,
    start: dateInput(draft.start, draft.allDay),
    end: durationInput(draft.end - draft.start, draft.allDay),
    allDay: draft.allDay,
    calendar: defaults.calendar,
    location: '',
    reminder: defaults.reminder,
    description: '',
  }
}

export function formFromEvent(
  e: Pick<
    CalendarEvent,
    'summary' | 'location' | 'description' | 'startMs' | 'endMs' | 'allDay' | 'source' | 'alarms'
  >
): FormValues {
  const alarm = e.alarms.find((a) => a > 0) ?? 0
  return {
    title: e.summary,
    start: dateInput(e.startMs, e.allDay),
    end: durationInput(e.endMs - e.startMs, e.allDay),
    allDay: e.allDay,
    calendar: e.source,
    location: e.location,
    reminder: alarm,
    description: e.description,
  }
}

export function toEventInput(
  values: FormValues,
  resolved: { start: number; end: number; allDay: boolean }
): EventInput {
  const time = (ms: number): string => (resolved.allDay ? dayKey(ms) : new Date(ms).toISOString())
  return {
    source: values.calendar,
    summary: values.title.trim(),
    start: time(resolved.start),
    end: time(resolved.end),
    allDay: resolved.allDay,
    location: values.location.trim(),
    description: values.description.trim(),
    alarmMin: values.reminder,
  }
}
