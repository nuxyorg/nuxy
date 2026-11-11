/** Locale-aware display helpers (pure; `Intl` with the active language). */
import type { RepeatRule } from '../types.ts'

type Translate = (key: string, vars?: Record<string, string | number>) => string

const DAY_MS = 86_400_000

function startOfDay(ms: number): number {
  const d = new Date(ms)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

/** `14:52` (locale clock). */
export function formatClock(at: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(at)
}

/** Exact time for the details panel, e.g. "Tuesday, November 10, 2026 at 2:52 PM". */
export function formatFull(at: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'full', timeStyle: 'short' }).format(at)
}

/**
 * Compact due time: `14:52` today, `tomorrow 09:00`, `Friday 09:00` within a week,
 * otherwise `Dec 24, 09:00`.
 */
export function formatDue(at: number, now: number, locale: string): string {
  const clock = formatClock(at, locale)
  const days = Math.round((startOfDay(at) - startOfDay(now)) / DAY_MS)
  if (days === 0) return clock
  if (days === 1 || days === -1) {
    const word = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(days, 'day')
    return `${word} ${clock}`
  }
  if (days > 1 && days < 7) {
    const weekday = new Intl.DateTimeFormat(locale, { weekday: 'long' }).format(at)
    return `${weekday} ${clock}`
  }
  const sameYear = new Date(at).getFullYear() === new Date(now).getFullYear()
  const date = new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
  }).format(at)
  return `${date}, ${clock}`
}

/** Localized weekday name for `day` (0 = Sunday). */
export function weekdayName(day: number, locale: string): string {
  // 2026-11-08 is a Sunday.
  return new Intl.DateTimeFormat(locale, { weekday: 'long' }).format(new Date(2026, 10, 8 + day))
}

/** "Every day 09:00" / "Weekdays 09:00" / "Every Monday 10:00" via locale keys. */
export function describeRepeat(rule: RepeatRule, locale: string, t: Translate): string {
  if (rule.every === 'week') {
    return t('repeat.week', { day: weekdayName(rule.day ?? 1, locale), time: rule.at })
  }
  return t(rule.every === 'weekday' ? 'repeat.weekday' : 'repeat.day', { time: rule.at })
}
