/* cspell:disable -- Turkish/English date vocabulary and fixtures. */
import { foldDiacritics, parseNaturalTimeAll, parseTokens, type TokenSpec } from '@nuxyorg/core'
import type { CalendarView } from '../types.ts'
import { addMonths, shiftDays, startOfDay, startOfMonth } from './grid.ts'

/** `@today @week @month`, `@calendar:"Personal"`, `@view:agenda|month`. */
export const TOKEN_SPEC: TokenSpec = {
  flags: ['today', 'week', 'month'],
  keys: ['calendar', 'view'],
}

export const RANGES = ['today', 'week', 'month'] as const
export type AgendaRangeFlag = (typeof RANGES)[number]
export const VIEWS: CalendarView[] = ['agenda', 'month']

/** Days the default agenda covers. */
export const AGENDA_HORIZON_DAYS = 60

export interface CalendarQuery {
  /** Free text (search), tokens and the date expression removed. */
  text: string
  view: CalendarView
  range: AgendaRangeFlag | null
  /** `@calendar:` value (name or uid). */
  calendar: string | null
  /** Date the agenda starts at / the month view selects. */
  jump: Date | null
}

/** Relative week/month phrases natural-time leaves alone. */
const PERIOD_PHRASES: Array<{ re: RegExp; resolve: (now: Date) => Date }> = [
  {
    re: /(?:^|\s)(next week|gelecek hafta|onumuzdeki hafta|haftaya)(?=\s|$)/,
    resolve: (now) => shiftDays(now, (1 - now.getDay() + 7) % 7 || 7),
  },
  {
    re: /(?:^|\s)(this week|bu hafta)(?=\s|$)/,
    resolve: (now) => startOfDay(now),
  },
  {
    re: /(?:^|\s)(next month|gelecek ay|onumuzdeki ay)(?=\s|$)/,
    resolve: (now) => startOfMonth(addMonths(startOfMonth(now), 1)),
  },
]

function extractJump(text: string, now: Date): { jump: Date | null; text: string } {
  const folded = foldDiacritics(text)
  for (const p of PERIOD_PHRASES) {
    const m = p.re.exec(folded)
    if (m) {
      const start = m.index + m[0].indexOf(m[1])
      const rest = `${text.slice(0, start)} ${text.slice(start + m[1].length)}`
      return { jump: p.resolve(now), text: rest.replace(/\s+/g, ' ').trim() }
    }
  }
  const { matches } = parseNaturalTimeAll(text, { now, preferFutureDates: true })
  const hit = matches.find((m) => m.kind === 'date' || m.kind === 'datetime')
  if (!hit) return { jump: null, text }
  return { jump: startOfDay(hit.at), text: hit.rest }
}

export function parseCalendarQuery(query: string, now: Date | number): CalendarQuery {
  const nowDate = new Date(now)
  const parsed = parseTokens(query, TOKEN_SPEC)
  const viewValue = parsed.values.view?.toLowerCase()
  const view: CalendarView = viewValue === 'month' ? 'month' : 'agenda'
  const range = RANGES.find((r) => parsed.flags.has(r)) ?? null
  const { jump, text } = extractJump(parsed.text, nowDate)
  return { text, view, range, calendar: parsed.values.calendar ?? null, jump }
}

/** `[from, to)` the agenda lists for a parsed query. */
export function agendaRange(q: CalendarQuery, now: Date | number): { from: Date; to: Date } {
  const from = startOfDay(q.jump ?? now)
  switch (q.range) {
    case 'today':
      return { from, to: shiftDays(from, 1) }
    case 'week':
      return { from, to: shiftDays(from, 7) }
    case 'month':
      return { from, to: addMonths(from, 1) }
    default:
      return { from, to: shiftDays(from, AGENDA_HORIZON_DAYS) }
  }
}

/** True when `calendar` (from `@calendar:`) names this source (case/diacritic-insensitive). */
export function matchesCalendar(
  filter: string | null,
  source: { uid: string; name: string }
): boolean {
  if (!filter) return true
  const f = foldDiacritics(filter)
  return foldDiacritics(source.name) === f || source.uid === filter
}
