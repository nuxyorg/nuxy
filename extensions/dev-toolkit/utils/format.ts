const pad = (n: number, width = 2) => String(n).padStart(width, '0')

/** `YYYY-MM-DD HH:mm:ss` in local time. */
export function formatLocal(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

/** `YYYY-MM-DD HH:mm:ss` in UTC. */
export function formatUtc(ms: number): string {
  return new Date(ms).toISOString().slice(0, 19).replace('T', ' ')
}

/** `YYYY-MM-DD HH:mm:ss` in an IANA zone. */
export function formatInZone(ms: number, zone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(ms))
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00'
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}:${get('second')}`
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** RFC 2822 with the local offset: `Tue, 24 Nov 2026 10:05:09 +0300`. */
export function rfc2822(ms: number): string {
  const d = new Date(ms)
  const offset = -d.getTimezoneOffset()
  const sign = offset >= 0 ? '+' : '-'
  const abs = Math.abs(offset)
  return `${DAYS[d.getDay()]}, ${pad(d.getDate())} ${MONTHS[d.getMonth()]} ${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())} ${sign}${pad(Math.floor(abs / 60))}${pad(abs % 60)}`
}

const UNITS: Array<[Intl.RelativeTimeFormatUnit, number]> = [
  ['second', 60],
  ['minute', 3600],
  ['hour', 86400],
  ['day', 30 * 86400],
  ['month', 365 * 86400],
]

/** "3 hours ago" / "in 2 days", in `locale`. */
export function relativeTime(ms: number, now: number, locale: string): string {
  const seconds = (ms - now) / 1000
  const abs = Math.abs(seconds)
  let unit: Intl.RelativeTimeFormatUnit = 'year'
  let size = 365 * 86400
  let prev = 1
  for (const [u, limit] of UNITS) {
    if (abs < limit) {
      unit = u
      size = prev
      break
    }
    prev = limit
  }
  const value = Math.round(seconds / size)
  try {
    return new Intl.RelativeTimeFormat(locale, { numeric: 'always' }).format(value, unit)
  } catch {
    return new Intl.RelativeTimeFormat('en', { numeric: 'always' }).format(value, unit)
  }
}

/** The weekday name of `ms` (local) in `locale`. */
export function weekdayName(ms: number, locale: string): string {
  return new Date(ms).toLocaleDateString(locale, { weekday: 'long' })
}

/** Integer with a locale-independent form (no grouping). */
export function plainNumber(n: number, maxFraction = 2): string {
  return n.toLocaleString('en', { maximumFractionDigits: maxFraction, useGrouping: false })
}
