/**
 * Pure time zone maths on top of `Intl` (no tz database of our own).
 * Every function takes the instant explicitly, so DST is always evaluated for
 * the real date in question, never for "today".
 */

export interface WallClock {
  year: number
  /** 1–12 */
  month: number
  day: number
  hour: number
  minute: number
  second?: number
}

export interface ZonedWallClock extends Required<WallClock> {
  /** 0 = Sunday … 6 = Saturday */
  weekday: number
}

const formatters = new Map<string, Intl.DateTimeFormat>()
const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }

function partsFormatter(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
      weekday: 'short',
    })
    formatters.set(tz, f)
  }
  return f
}

/** Wall-clock fields of `date` in `tz`. */
export function wallClock(date: Date | number, tz: string): ZonedWallClock {
  const parts = partsFormatter(tz).formatToParts(new Date(date))
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? '0'
  const hour = Number(get('hour'))
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
    hour: hour === 24 ? 0 : hour,
    minute: Number(get('minute')),
    second: Number(get('second')),
    weekday: WEEKDAYS[get('weekday')] ?? 0,
  }
}

/** UTC offset of `tz` at that instant, in minutes (Tokyo → 540). */
export function offsetMinutes(date: Date | number, tz: string): number {
  const ms = Math.floor(new Date(date).getTime() / 1000) * 1000
  const w = wallClock(ms, tz)
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second)
  return Math.round((asUtc - ms) / 60000)
}

/** The instant at which the wall clock in `tz` shows `wall` (DST-aware). */
export function wallToUtc(wall: WallClock, tz: string): Date {
  const guess = Date.UTC(
    wall.year,
    wall.month - 1,
    wall.day,
    wall.hour,
    wall.minute,
    wall.second ?? 0
  )
  const first = offsetMinutes(guess, tz)
  let t = guess - first * 60000
  const second = offsetMinutes(t, tz)
  if (second !== first) t = guess - second * 60000
  return new Date(t)
}

export interface DstChange {
  at: Date
  /** Offset (minutes) before the change. */
  before: number
  /** Offset (minutes) after the change. */
  after: number
}

const DAY_MS = 86_400_000

/** Next offset change of `tz` after `from` within `horizonDays`, to the minute. */
export function nextDstChange(
  tz: string,
  from: Date | number,
  horizonDays = 400
): DstChange | null {
  const start = new Date(from).getTime()
  const base = offsetMinutes(start, tz)
  let lo = start
  for (let d = 1; d <= horizonDays; d++) {
    const hi = start + d * DAY_MS
    if (offsetMinutes(hi, tz) !== base) {
      let a = lo
      let b = hi
      while (b - a > 60000) {
        const mid = a + Math.floor((b - a) / 2 / 60000) * 60000
        if (offsetMinutes(mid, tz) === base) a = mid
        else b = mid
      }
      return { at: new Date(b), before: base, after: offsetMinutes(b, tz) }
    }
    lo = hi
  }
  return null
}

/** Calendar-day difference of the wall date in `tz` vs. `refTz` at that instant. */
export function calendarDayDiff(date: Date | number, tz: string, refTz: string): number {
  const a = wallClock(date, tz)
  const b = wallClock(date, refTz)
  return Math.round(
    (Date.UTC(a.year, a.month - 1, a.day) - Date.UTC(b.year, b.month - 1, b.day)) / DAY_MS
  )
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

/** `540` → `UTC+09:00`. */
export function formatUtcOffset(minutes: number): string {
  const sign = minutes < 0 ? '-' : '+'
  const abs = Math.abs(minutes)
  return `UTC${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
}

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

/** Rough day/night for the icon: 06:00–18:00 local wall time is day. */
export function isDaytime(date: Date | number, tz: string): boolean {
  const h = wallClock(date, tz).hour
  return h >= 6 && h < 18
}

/** The system time zone. */
export function systemTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
}

/** Last path segment of an IANA id as a readable name (`America/New_York` → `New York`). */
export function zoneCityName(tz: string): string {
  return (tz.split('/').pop() ?? tz).replace(/_/g, ' ')
}

/** Formats `HH:MM` in `tz`; `hour12` null → the locale's default. */
export function formatTime(
  date: Date | number,
  tz: string,
  locale: string,
  hour12: boolean | null = null
): string {
  const use12 = hour12 ?? localeUses12h(locale)
  return new Intl.DateTimeFormat(safeLocale(locale), {
    timeZone: tz,
    hour: use12 ? 'numeric' : '2-digit',
    minute: '2-digit',
    ...(use12 ? { hour12: true } : { hourCycle: 'h23' as const }),
  }).format(new Date(date))
}

/** Short weekday in `tz` (`Wed`). */
export function formatWeekday(date: Date | number, tz: string, locale: string): string {
  return new Intl.DateTimeFormat(safeLocale(locale), { timeZone: tz, weekday: 'short' }).format(
    new Date(date)
  )
}

/** Long date in `tz` (`Wednesday, 11 November 2026`). */
export function formatDate(date: Date | number, tz: string, locale: string): string {
  return new Intl.DateTimeFormat(safeLocale(locale), {
    timeZone: tz,
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(new Date(date))
}

/** Short date + time in `tz`, used for "next DST change". */
export function formatDateTime(
  date: Date | number,
  tz: string,
  locale: string,
  hour12: boolean | null = null
): string {
  const day = new Intl.DateTimeFormat(safeLocale(locale), {
    timeZone: tz,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(date))
  return `${day} ${formatTime(date, tz, locale, hour12)}`
}

function safeLocale(locale: string): string {
  try {
    return Intl.DateTimeFormat.supportedLocalesOf([locale]).length ? locale : 'en'
  } catch {
    return 'en'
  }
}

export function localeUses12h(locale: string): boolean {
  try {
    const hc = new Intl.DateTimeFormat(safeLocale(locale), { hour: 'numeric' }).resolvedOptions()
      .hourCycle
    return hc === 'h12' || hc === 'h11'
  } catch {
    return false
  }
}
