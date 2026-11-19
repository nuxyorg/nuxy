/* cspell:ignore yarın faturayı hatırlat */
/** How a repeating reminder recurs. `at` is local wall-clock `HH:MM`. */
export interface RepeatRule {
  every: 'day' | 'week' | 'weekday'
  at: string
  /** Weekday for `every: 'week'` (0 = Sunday … 6 = Saturday). */
  day?: number
}

/** One stored reminder (`reminders.json`). Times are epoch ms. */
export interface Reminder {
  id: string
  text: string
  dueAt: number
  createdAt: number
  repeat?: RepeatRule
  /** Set when a one-off reminder fired; it is then "done". */
  firedAt?: number
  /** Original due time before the first snooze. */
  snoozedFrom?: number
  /** Fired late because the app was not running at `dueAt`. */
  missed?: boolean
  /** Last firing of a repeating reminder (repeats never become done). */
  lastFiredAt?: number
}

/** Result of parsing omnibar text such as `yarın 9'da faturayı öde`. */
export interface ParsedReminder {
  /** Label with the time expression and keywords removed (may be empty). */
  text: string
  dueAt: number
  repeat?: RepeatRule
  /** A trigger word (`hatırlat`, `remind me`) was present. */
  keyword: boolean
}

/** Parsed time-only input (the edit form's time field). */
export interface ParsedWhen {
  dueAt: number
  repeat?: RepeatRule
}

export interface EvalPayload {
  text?: string
  glance?: boolean
}

export interface ProviderItem {
  id: string
  title: string
  /** Short form of `title` for the compact status-bar glance (e.g. `21°`). */
  glanceShort?: string
  subtitle?: string
  icon?: string
  confidence?: number
  execute?: { channel: string; payload?: unknown }
}

export interface CreatePayload {
  text?: string
}

export interface CreateResult {
  reminder: Reminder
  /** Asks the shell to hide the window after an omnibar create. */
  hide: true
}

export interface UpdatePayload {
  id?: string
  text?: string
  /** Natural-language time (`yarın 9:00`, `her gün 9:00`). */
  when?: string
}

export interface IdsPayload {
  ids?: string[]
}

export interface SnoozePayload extends IdsPayload {
  minutes?: number
}

export interface ListResult {
  reminders: Reminder[]
}
