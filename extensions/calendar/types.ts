// cspell:words prefs rrule rrggbb gobject caldav neighbour colours colour freqs yarın dişçi
/** A calendar source from Evolution Data Server (`eds.py sources`). */
export interface CalendarSource {
  uid: string
  name: string
  /** `#rrggbb` or null when EDS has no colour. */
  color: string | null
  readonly: boolean
  /** EDS backend name, e.g. `local`, `contacts`, `caldav`. */
  backend: string
}

/**
 * One event instance as printed by `eds.py list` (recurrences already expanded).
 * Timed events carry UTC ISO strings (`2026-11-10T12:00:00Z`); all-day events
 * carry dates (`2026-11-10`) with an exclusive `end`.
 */
export interface RawEvent {
  uid: string
  /** Recurrence id of this instance (iCal form), null for single events. */
  rid: string | null
  source: string
  summary: string
  location: string
  description: string
  start: string
  end: string
  allDay: boolean
  recurring: boolean
  rrule: string | null
  attendees: string[]
  organizer: string | null
  /** Reminder offsets in minutes before the start. */
  alarms: number[]
}

/** A normalized event used by the UI. */
export interface CalendarEvent extends RawEvent {
  /** Stable row key: `source|uid|rid`. */
  key: string
  startMs: number
  endMs: number
  calendarName: string
  color: string | null
  readonly: boolean
}

/** Result envelope printed by `eds.py`. */
export type EdsResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: EdsErrorCode; message?: string }

export type EdsErrorCode =
  | 'missing-deps'
  | 'not-found'
  | 'read-only'
  | 'bad-args'
  | 'eds'
  | 'unknown'

export interface ListPayload {
  /** ISO start (inclusive). */
  from: string
  /** ISO end (exclusive). */
  to: string
  source?: string
}

export interface ListResult {
  sources: CalendarSource[]
  events: RawEvent[]
}

/** Payload for `create`/`update` (times as ISO UTC, or `YYYY-MM-DD` when all-day). */
export interface EventInput {
  source: string
  summary: string
  start: string
  end: string
  allDay: boolean
  location: string
  description: string
  /** Minutes before the start; 0 = no reminder. */
  alarmMin: number
}

export type RecurrenceScope = 'this' | 'all'

export interface UpdatePayload extends EventInput {
  uid: string
  rid?: string | null
  mode: RecurrenceScope
  /** Start of the edited instance before the change (ISO), used to shift a whole series. */
  origStart?: string
}

export interface DeletePayload {
  source: string
  uid: string
  rid?: string | null
  mode: RecurrenceScope
}

export interface MovePayload {
  source: string
  uid: string
  target: string
}

/** A new event parsed from omnibar text such as `yarın 14:00 dişçi 1s`. */
export interface EventDraft {
  title: string
  /** Epoch ms. */
  start: number
  /** Epoch ms (exclusive end for all-day drafts). */
  end: number
  allDay: boolean
}

export interface ComposePayload {
  text?: string
}

export interface EvalPayload {
  text?: string
  glance?: boolean
}

export interface EvalItem {
  id: string
  title: string
  /** Short form of `title` for the compact status-bar glance (e.g. `21°`). */
  glanceShort?: string
  subtitle?: string
  value?: string
  icon?: string
  confidence?: number
  execute?: { channel: string; payload?: unknown }
  /** Shell presentation override: `'row'` lists it under the rows despite `providerType: "result"`. */
  display?: 'card' | 'row'
}

export interface OpenToolResult {
  toolId: string
  query: string
}

export type CalendarView = 'agenda' | 'month'
