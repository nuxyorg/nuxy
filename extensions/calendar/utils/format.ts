// cspell:words prefs rrule rrggbb gobject caldav neighbour colours colour freqs
import type { EventDraft } from '../types.ts'
import { DAY_MS, sameDay, shiftDays, startOfDay } from './grid.ts'

/** Already-translated relative labels. */
export interface DayLabels {
  today: string
  tomorrow: string
  yesterday: string
  allDay: string
}

export function formatTime(ms: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(ms)
}

/** "Fri 13 Nov" (locale order). */
export function formatShortDate(date: Date | number, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(date)
}

export function formatLongDate(date: Date | number, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(date)
}

export function formatMonthTitle(date: Date, locale: string): string {
  return new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(date)
}

/** "Today" / "Tomorrow" / "Yesterday", else a short date. */
export function dayLabel(
  date: Date | number,
  now: Date | number,
  locale: string,
  labels: DayLabels
): string {
  if (sameDay(date, now)) return labels.today
  if (sameDay(date, shiftDays(now, 1))) return labels.tomorrow
  if (sameDay(date, shiftDays(now, -1))) return labels.yesterday
  return formatShortDate(date, locale)
}

/** "in 5 days" / "6 days ago"; empty within ±1 day (the day label covers those). */
export function relativeDays(date: Date | number, now: Date | number, locale: string): string {
  const a = startOfDay(date)
  const b = startOfDay(now)
  // Date.UTC keeps the difference whole across DST changes.
  const diff = Math.round(
    (Date.UTC(a.getFullYear(), a.getMonth(), a.getDate()) -
      Date.UTC(b.getFullYear(), b.getMonth(), b.getDate())) /
      DAY_MS
  )
  if (Math.abs(diff) <= 1) return ''
  return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(diff, 'day')
}

/** "15:00–16:00", "15:00" for zero-length events, or the all-day label. */
export function formatEventTime(
  e: { startMs: number; endMs: number; allDay: boolean },
  locale: string,
  labels: DayLabels
): string {
  if (e.allDay) {
    const days = Math.round((e.endMs - e.startMs) / DAY_MS)
    if (days <= 1) return labels.allDay
    return `${formatShortDate(e.startMs, locale)} – ${formatShortDate(e.endMs - DAY_MS, locale)}`
  }
  const start = formatTime(e.startMs, locale)
  if (e.endMs <= e.startMs) return start
  const end = sameDay(e.startMs, e.endMs)
    ? formatTime(e.endMs, locale)
    : `${formatShortDate(e.endMs, locale)} ${formatTime(e.endMs, locale)}`
  return `${start}–${end}`
}

/** "Tomorrow 14:00–15:00" / "Thu 12 Nov All day". */
export function formatDraftWhen(
  draft: EventDraft,
  now: Date | number,
  locale: string,
  labels: DayLabels
): string {
  const day = dayLabel(draft.start, now, locale, labels)
  const time = formatEventTime(
    { startMs: draft.start, endMs: draft.end, allDay: draft.allDay },
    locale,
    labels
  )
  return draft.allDay && time !== labels.allDay ? time : `${day} ${time}`
}

const FREQS = ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'] as const

/**
 * Short description of an RRULE via already-translated labels, e.g.
 * `FREQ=WEEKLY;INTERVAL=2` → labels.weekly with `{interval: 2}`.
 *
 * @param label - `(freq, interval) => text`; unknown rules come back raw.
 */
export function describeRrule(
  rrule: string | null,
  label: (freq: 'daily' | 'weekly' | 'monthly' | 'yearly', interval: number) => string
): string | null {
  if (!rrule) return null
  const parts = Object.fromEntries(
    rrule.split(';').map((p) => {
      const [k, v] = p.split('=')
      return [k?.toUpperCase(), v ?? '']
    })
  )
  const freq = FREQS.find((f) => f === parts.FREQ?.toUpperCase())
  if (!freq) return rrule
  const interval = Math.max(1, parseInt(parts.INTERVAL ?? '1', 10) || 1)
  return label(freq.toLowerCase() as 'daily' | 'weekly' | 'monthly' | 'yearly', interval)
}

/** Only `#rgb`/`#rrggbb(aa)` colours from EDS are used in styles. */
export function safeColor(color: string | null): string | null {
  return color && /^#[0-9a-f]{3,8}$/i.test(color) ? color : null
}
