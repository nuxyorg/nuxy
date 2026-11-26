import { foldDiacritics } from '@nuxyorg/core'
import type { CalendarEvent, CalendarSource, RawEvent } from '../types.ts'
import { DAY_MS, dayKey, shiftDays, startOfDay } from './grid.ts'

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/

/** EDS time string → epoch ms. Dates (`YYYY-MM-DD`) are local midnight. */
export function parseEdsTime(value: string): number {
  const m = DATE_ONLY.exec(value)
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime()
  return Date.parse(value)
}

export function eventKey(e: Pick<RawEvent, 'source' | 'uid' | 'rid'>): string {
  return `${e.source}|${e.uid}|${e.rid ?? ''}`
}

/** Adds calendar metadata and epoch times, drops duplicates and sorts by start. */
export function normalizeEvents(raw: RawEvent[], sources: CalendarSource[]): CalendarEvent[] {
  const byUid = new Map(sources.map((s) => [s.uid, s]))
  const seen = new Set<string>()
  const out: CalendarEvent[] = []
  for (const e of raw) {
    const key = eventKey(e)
    if (seen.has(key)) continue
    seen.add(key)
    const startMs = parseEdsTime(e.start)
    if (!Number.isFinite(startMs)) continue
    const parsedEnd = parseEdsTime(e.end)
    const endMs = Number.isFinite(parsedEnd) && parsedEnd >= startMs ? parsedEnd : startMs
    const source = byUid.get(e.source)
    out.push({
      ...e,
      key,
      startMs,
      endMs,
      calendarName: source?.name ?? e.source,
      color: source?.color ?? null,
      readonly: source?.readonly ?? true,
    })
  }
  return out.sort((a, b) => a.startMs - b.startMs || a.summary.localeCompare(b.summary))
}

function overlaps(e: CalendarEvent, from: number, to: number): boolean {
  if (e.endMs === e.startMs) return e.startMs >= from && e.startMs < to
  return e.startMs < to && e.endMs > from
}

/** Events overlapping the local day of `day`. */
export function eventsOnDay(events: CalendarEvent[], day: Date | number): CalendarEvent[] {
  const from = startOfDay(day).getTime()
  const to = shiftDays(day, 1).getTime()
  return events.filter((e) => overlaps(e, from, to))
}

/** Events overlapping `[from, to)`. */
export function eventsInRange(events: CalendarEvent[], from: number, to: number): CalendarEvent[] {
  return events.filter((e) => overlaps(e, from, to))
}

/** Events per `YYYY-MM-DD` for every day in `[from, to)` they cover; all-day first. */
export function eventsByDay(
  events: CalendarEvent[],
  from: Date | number,
  to: Date | number
): Map<string, CalendarEvent[]> {
  const map = new Map<string, CalendarEvent[]>()
  const start = startOfDay(from)
  const end = startOfDay(to).getTime()
  for (let day = start; day.getTime() < end; day = shiftDays(day, 1)) {
    const list = eventsOnDay(events, day)
    if (!list.length) continue
    map.set(
      dayKey(day),
      list.sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.startMs - b.startMs)
    )
  }
  return map
}

/** Up to `limit` events starting after the local day of `day`, within `horizonDays`. */
export function upcomingEvents(
  events: CalendarEvent[],
  day: Date | number,
  limit: number,
  horizonDays: number
): CalendarEvent[] {
  const from = shiftDays(day, 1).getTime()
  const to = shiftDays(day, 1 + horizonDays).getTime()
  return events.filter((e) => e.startMs >= from && e.startMs < to).slice(0, limit)
}

export interface DayGroup {
  /** `YYYY-MM-DD`. */
  day: string
  date: Date
  events: CalendarEvent[]
}

/**
 * Groups events under their start day; events that began before `rangeStart`
 * and are still running are listed under the range's first day, finished ones
 * are dropped.
 */
export function groupByDay(events: CalendarEvent[], rangeStart: Date | number): DayGroup[] {
  const first = startOfDay(rangeStart).getTime()
  const groups = new Map<string, DayGroup>()
  for (const e of events) {
    if (e.endMs <= first && e.startMs < first) continue
    const date = startOfDay(Math.max(e.startMs, first))
    const key = dayKey(date)
    let group = groups.get(key)
    if (!group) {
      group = { day: key, date, events: [] }
      groups.set(key, group)
    }
    group.events.push(e)
  }
  return [...groups.values()].sort((a, b) => a.date.getTime() - b.date.getTime())
}

export function todayEvents(events: CalendarEvent[], now: Date | number): CalendarEvent[] {
  return eventsOnDay(events, now)
}

/** The next timed event starting after `now` within `horizonMs` (default 24 h). */
export function nextEvent(
  events: CalendarEvent[],
  now: Date | number,
  horizonMs = DAY_MS
): CalendarEvent | null {
  const t = new Date(now).getTime()
  return events.find((e) => !e.allDay && e.startMs > t && e.startMs <= t + horizonMs) ?? null
}

/** Every whitespace-separated word must appear in the title, location or description. */
export function filterByText(events: CalendarEvent[], text: string): CalendarEvent[] {
  const words = foldDiacritics(text).split(/\s+/).filter(Boolean)
  if (!words.length) return events
  return events.filter((e) => {
    const hay = foldDiacritics(`${e.summary}\n${e.location}\n${e.description}`)
    return words.every((w) => hay.includes(w))
  })
}
