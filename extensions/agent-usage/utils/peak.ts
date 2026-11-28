import type { TranslateFn } from '@nuxyorg/extension-sdk'
import type { AgentUsage, UsageWindow } from '../types.ts'
import { formatDuration } from './format.ts'

/**
 * Claude peak hours: weekdays 05:00–11:00 America/Los_Angeles.
 * During peak the 5-hour session limit drains faster; weekly limits are unaffected.
 */
const PEAK_TZ = 'America/Los_Angeles'
const PEAK_START_MIN = 5 * 60
const PEAK_END_MIN = 11 * 60
const MINUTE = 60_000
const DAY_MIN = 24 * 60

/** Session use at which peak hours turn "caution" into "wait". */
const PEAK_SESSION_HIGH = 60
/** Any limit at or above this is treated as nearly full. */
const NEARLY_FULL = 90

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }

const fmt = new Intl.DateTimeFormat('en-US', {
  timeZone: PEAK_TZ,
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

/** Weekday (0 = Sunday) and minute of day in Los Angeles. */
function laClock(at: number): { day: number; min: number } {
  const parts = Object.fromEntries(fmt.formatToParts(at).map((p) => [p.type, p.value]))
  return {
    day: WEEKDAYS[parts.weekday ?? 'Sun'] ?? 0,
    min: Number(parts.hour) * 60 + Number(parts.minute),
  }
}

const isWeekday = (day: number) => day >= 1 && day <= 5

export interface PeakState {
  peak: boolean
  /** Epoch ms when peak ends (during peak) or next starts (off-peak). */
  changesAt: number
}

export function claudePeak(now: number): PeakState {
  const { day, min } = laClock(now)
  const weekday = isWeekday(day)
  const peak = weekday && min >= PEAK_START_MIN && min < PEAK_END_MIN

  let daysAhead = 0
  let target = PEAK_START_MIN
  if (peak) target = PEAK_END_MIN
  else if (!(weekday && min < PEAK_START_MIN)) {
    daysAhead = 1
    while (!isWeekday((day + daysAhead) % 7)) daysAhead++
  }

  // Wall-clock distance, then correct for a DST change in between.
  const base = now - (now % MINUTE)
  let at = base + (daysAhead * DAY_MIN + target - min) * MINUTE
  let drift = target - laClock(at).min
  if (drift > DAY_MIN / 2) drift -= DAY_MIN
  if (drift < -DAY_MIN / 2) drift += DAY_MIN
  at += drift * MINUTE
  return { peak, changesAt: at }
}

export type AdviceVerdict = 'go' | 'caution' | 'wait'
export type AdviceReason = 'offPeak' | 'peak' | 'peakSessionHigh' | 'sessionFull' | 'weeklyFull'

export interface NowAdvice {
  verdict: AdviceVerdict
  reason: AdviceReason
  /** When the situation changes (reset, peak start/end), or null. */
  changesAt: number | null
}

/** A window that already reset counts as empty. */
function liveUse(w: UsageWindow, now: number): number {
  return w.resetsAt !== null && w.resetsAt <= now ? 0 : w.usedPercent
}

function fullest(windows: UsageWindow[], now: number): UsageWindow | null {
  let top: UsageWindow | null = null
  for (const w of windows) if (!top || liveUse(w, now) > liveUse(top, now)) top = w
  return top
}

/** "Should I use Claude right now?" — only Claude has peak-hour pricing of limits. */
export function nowAdvice(agent: AgentUsage, now: number): NowAdvice | null {
  if (agent.id !== 'claude') return null
  const session = fullest(
    agent.windows.filter((w) => w.kind === 'session'),
    now
  )
  const weekly = fullest(
    agent.windows.filter((w) => w.kind === 'weekly'),
    now
  )
  const sessionUse = session ? liveUse(session, now) : 0

  if (weekly && liveUse(weekly, now) >= NEARLY_FULL)
    return { verdict: 'wait', reason: 'weeklyFull', changesAt: weekly.resetsAt }
  if (session && sessionUse >= NEARLY_FULL)
    return { verdict: 'wait', reason: 'sessionFull', changesAt: session.resetsAt }

  const p = claudePeak(now)
  if (!p.peak) return { verdict: 'go', reason: 'offPeak', changesAt: p.changesAt }
  if (sessionUse >= PEAK_SESSION_HIGH)
    return { verdict: 'wait', reason: 'peakSessionHigh', changesAt: p.changesAt }
  return { verdict: 'caution', reason: 'peak', changesAt: p.changesAt }
}

/** `error` is avoided: it sets role=alert, which would re-announce on every reload. */
export const ADVICE_VARIANT: Record<AdviceVerdict, 'success' | 'info' | 'warning'> = {
  go: 'success',
  caution: 'info',
  wait: 'warning',
}

export function adviceText(a: NowAdvice, now: number, t: TranslateFn): string {
  const time = a.changesAt === null ? '' : formatDuration(a.changesAt - now)
  return t(`advice.${a.reason}`, { time })
}
