export type Phase = 'work' | 'shortBreak' | 'longBreak'
export type Status = 'idle' | 'running' | 'paused'

/** Session lengths in minutes and how many focus sessions earn a long break. */
export interface Durations {
  work: number
  shortBreak: number
  longBreak: number
  longBreakEvery: number
}

/** Focus totals for one local day (`date` is `YYYY-MM-DD`). */
export interface DayStats {
  date: string
  completed: number
  focusMs: number
}

/** One ended session (`state.history`, newest first). */
export interface HistoryEntry {
  phase: Phase
  task: string
  /** Time actually run, pauses excluded. */
  ms: number
  endedAt: number
  /** Skipped or reset before the end. */
  skipped: boolean
}

/** The whole timer (`state.json`). Times are epoch ms. */
export interface PomodoroState {
  phase: Phase
  status: Status
  /** Set while running. */
  endsAt: number | null
  /** Time left while paused or idle. */
  remainingMs: number
  /** Full length of the current session (for progress). */
  durationMs: number
  /** Focus sessions finished since the last long break. */
  completed: number
  task: string
  today: DayStats
  /** Recently ended sessions, newest first (capped). */
  history: HistoryEntry[]
}

export interface SessionEnd {
  /** The phase that just ended. */
  finished: Phase
  /** A focus session ended naturally (not skipped). */
  counted: boolean
  state: PomodoroState
}

export interface StartPayload {
  task?: string
  /** Custom focus length for this session only. */
  minutes?: number
}

/** `pomodoro 50 write report` → minutes 50, task `write report`. */
export interface ParsedCommand {
  minutes?: number
  task: string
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

export interface StateResult {
  state: PomodoroState
  durations: Durations
}

export interface StartResult extends StateResult {
  /** Asks the shell to hide the window after an omnibar start. */
  hide: true
}
