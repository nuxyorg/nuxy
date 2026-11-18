import type {
  DayStats,
  Durations,
  HistoryEntry,
  Phase,
  PomodoroState,
  SessionEnd,
} from '../types.ts'

const MIN = 60_000
/** Ended sessions kept in `state.history`. */
export const HISTORY_LIMIT = 50
/** Sessions shorter than this (e.g. skipped before starting) are not recorded. */
const MIN_RECORDED_MS = 1000

export const DEFAULT_DURATIONS: Durations = {
  work: 25,
  shortBreak: 5,
  longBreak: 15,
  longBreakEvery: 4,
}

/** Local calendar day as `YYYY-MM-DD`. */
export function dayKey(now: number): string {
  const d = new Date(now)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function emptyDay(now: number): DayStats {
  return { date: dayKey(now), completed: 0, focusMs: 0 }
}

export function phaseMs(phase: Phase, d: Durations): number {
  return d[phase] * MIN
}

export function initialState(d: Durations, now: number): PomodoroState {
  const ms = phaseMs('work', d)
  return {
    phase: 'work',
    status: 'idle',
    endsAt: null,
    remainingMs: ms,
    durationMs: ms,
    completed: 0,
    task: '',
    today: emptyDay(now),
    history: [],
  }
}

/** Prepends the session `s` as it stands at `now`, if it actually ran. */
function record(s: PomodoroState, now: number, skipped: boolean): HistoryEntry[] {
  const history = s.history ?? []
  const ms = s.durationMs - remaining(s, now)
  if (ms < MIN_RECORDED_MS) return history
  const entry: HistoryEntry = { phase: s.phase, task: s.task, ms, endedAt: now, skipped }
  return [entry, ...history].slice(0, HISTORY_LIMIT)
}

/** Starts the day's totals over once the local date changes. */
export function rollDay(s: PomodoroState, now: number): PomodoroState {
  return s.today.date === dayKey(now) ? s : { ...s, today: emptyDay(now) }
}

export function remaining(s: PomodoroState, now: number): number {
  return s.status === 'running' && s.endsAt !== null ? Math.max(0, s.endsAt - now) : s.remainingMs
}

/** Share of the current session already elapsed, 0…1. */
export function progress(s: PomodoroState, now: number): number {
  if (s.durationMs <= 0) return 0
  return Math.min(1, Math.max(0, 1 - remaining(s, now) / s.durationMs))
}

/** Runs an idle session; `minutes` overrides the focus length once. */
export function start(
  s: PomodoroState,
  now: number,
  opts: { task?: string; minutes?: number } = {}
): PomodoroState {
  let { remainingMs, durationMs } = s
  if (opts.minutes && s.phase === 'work') {
    remainingMs = durationMs = opts.minutes * MIN
  }
  return {
    ...rollDay(s, now),
    status: 'running',
    endsAt: now + remainingMs,
    remainingMs,
    durationMs,
    task: opts.task !== undefined ? opts.task.trim() : s.task,
  }
}

export function pause(s: PomodoroState, now: number): PomodoroState {
  if (s.status !== 'running') return s
  return { ...s, status: 'paused', endsAt: null, remainingMs: remaining(s, now) }
}

export function resume(s: PomodoroState, now: number): PomodoroState {
  if (s.status !== 'paused') return s
  return { ...s, status: 'running', endsAt: now + s.remainingMs }
}

function nextPhase(s: PomodoroState, completed: number, d: Durations): Phase {
  if (s.phase !== 'work') return 'work'
  return completed > 0 && completed % d.longBreakEvery === 0 ? 'longBreak' : 'shortBreak'
}

/** Ends the current session (`counted` = it ran to the end) and sets up the next one. */
function advance(
  s: PomodoroState,
  d: Durations,
  now: number,
  counted: boolean,
  autoStart: boolean
): SessionEnd {
  const finished = s.phase
  const base = rollDay(s, now)
  const today = { ...base.today }
  let completed = s.completed
  if (finished === 'work') {
    today.focusMs += s.durationMs - remaining(s, now)
    if (counted) {
      today.completed += 1
      completed += 1
    }
  }
  const phase = nextPhase(s, completed, d)
  if (finished === 'longBreak') completed = 0
  const ms = phaseMs(phase, d)
  const next: PomodoroState = {
    ...base,
    phase,
    status: 'idle',
    endsAt: null,
    remainingMs: ms,
    durationMs: ms,
    completed,
    today,
    history: record(s, now, !counted),
  }
  return {
    finished,
    counted: counted && finished === 'work',
    state: autoStart ? start(next, now) : next,
  }
}

export function complete(
  s: PomodoroState,
  d: Durations,
  now: number,
  autoStart: boolean
): SessionEnd {
  return advance(s, d, now, true, autoStart)
}

export function skip(s: PomodoroState, d: Durations, now: number): SessionEnd {
  return advance(s, d, now, false, false)
}

/** Back to an idle focus session; the task and today's totals stay. */
export function reset(s: PomodoroState, d: Durations, now: number): PomodoroState {
  const base = rollDay(s, now)
  return {
    ...initialState(d, now),
    task: base.task,
    today: base.today,
    history: record(s, now, true),
  }
}
