/* cspell:disable -- Turkish/English date vocabulary and fixtures. */
import { foldDiacritics, parseNaturalTimeAll } from '@nuxyorg/core'
import type { EventDraft } from '../types.ts'
import { DAY_MS, shiftDays, startOfDay } from './grid.ts'

export const DEFAULT_DURATION_MS = 3_600_000

/** Whole-input keywords that show today's agenda card (compared folded). */
const AGENDA_KEYWORDS = new Set(
  ['takvim', 'ajanda', 'bugun', 'today', 'agenda', 'calendar', 'カレンダー', '今日', '予定'].map(
    (k) => foldDiacritics(k)
  )
)

export function isAgendaKeyword(text: string): boolean {
  return AGENDA_KEYWORDS.has(foldDiacritics(text.trim()))
}

export interface DraftOptions {
  defaultDurationMs?: number
}

/**
 * Parses omnibar text such as `yarın 14:00 dişçi 1s` into a new-event draft:
 * the first date/datetime is the start, an optional duration the length
 * (default 1 h), the remaining words the title. Date-only input is all-day.
 *
 * @returns null when there is no date/time, no title, or the start is in the past.
 */
export function parseDraft(
  text: string,
  now: Date | number,
  options: DraftOptions = {}
): EventDraft | null {
  if (!text.trim()) return null
  const nowDate = new Date(now)
  const { matches, rest } = parseNaturalTimeAll(text, { now: nowDate })
  const when = matches.find((m) => m.kind === 'datetime' || m.kind === 'date')
  const title = rest.trim()
  // A bare day-part word ("gece ışığı") is part of the text, not a time.
  if (!when || !title || when.vague) return null
  const duration = matches.find((m) => m.kind === 'duration')?.durationMs

  if (when.kind === 'date') {
    const start = startOfDay(when.at)
    if (start.getTime() < startOfDay(nowDate).getTime()) return null
    const days = Math.max(1, Math.round((duration ?? DAY_MS) / DAY_MS))
    return { title, start: start.getTime(), end: shiftDays(start, days).getTime(), allDay: true }
  }

  const start = when.at.getTime()
  if (start < startOfDay(nowDate).getTime()) return null
  const length = duration ?? options.defaultDurationMs ?? DEFAULT_DURATION_MS
  return { title, start, end: start + length, allDay: false }
}
