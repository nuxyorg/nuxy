import type { Conversion, ConversionContext, Kind } from '../../types.ts'
import {
  formatInZone,
  formatLocal,
  formatUtc,
  relativeTime,
  rfc2822,
  weekdayName,
} from '../format.ts'

const MIN_MS = 0
const MAX_MS = Date.UTC(2100, 0, 1)

/** Epoch ms of a 9–10 digit (seconds) or 12–13 digit (ms) Unix time within 1970–2100. */
export function parseUnix(input: string): { ms: number; unit: 's' | 'ms' } | null {
  if (!/^\d{9,10}$|^\d{12,13}$/.test(input)) return null
  const n = Number(input)
  const unit = input.length <= 10 ? 's' : 'ms'
  const ms = unit === 's' ? n * 1000 : n
  return ms >= MIN_MS && ms < MAX_MS ? { ms, unit } : null
}

const ISO =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:?\d{2})?)?$/i
const RFC2822 =
  /^(?:[A-Z][a-z]{2},\s*)?\d{1,2}\s+[A-Z][a-z]{2}\s+\d{4}\s+\d{2}:\d{2}(?::\d{2})?\s*(?:[+-]\d{4}|GMT|UTC|UT|Z)?$/

/** Epoch ms of an ISO 8601 / RFC 2822 / `YYYY-MM-DD HH:mm` date; null when invalid. */
export function parseDate(input: string): number | null {
  const m = ISO.exec(input)
  if (m) {
    const [, y, mo, d, h = '0', mi = '0', s = '0', frac = '', zone] = m
    const [year, month, day, hour, minute, second] = [y, mo, d, h, mi, s].map(Number)
    // Reject rolled-over values such as 2026-02-30 or 25:00.
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
    if (month < 1 || month > 12 || day < 1 || day > daysInMonth) return null
    if (hour > 23 || minute > 59 || second > 59) return null
    const ms = Number(frac.padEnd(3, '0').slice(0, 3))
    if (!zone) return new Date(year, month - 1, day, hour, minute, second, ms).getTime()
    let at = Date.UTC(year, month - 1, day, hour, minute, second, ms)
    if (zone.toUpperCase() !== 'Z') {
      const sign = zone[0] === '-' ? -1 : 1
      const digits = zone.slice(1).replace(':', '')
      at -= sign * (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2))) * 60_000
    }
    return at
  }
  if (RFC2822.test(input)) {
    const at = Date.parse(input)
    return Number.isFinite(at) ? at : null
  }
  return null
}

function common(ms: number, ctx: ConversionContext): Conversion[] {
  const { t } = ctx
  return [
    { id: 'relative', label: t('time.relative'), run: () => relativeTime(ms, ctx.now, ctx.locale) },
    { id: 'weekday', label: t('time.weekday'), run: () => weekdayName(ms, ctx.locale) },
  ]
}

export const unixKind: Kind = {
  kind: 'unix',

  detect(input) {
    return parseUnix(input) ? 0.9 : 0
  },

  conversions(input, ctx): Conversion[] {
    const parsed = parseUnix(input)
    if (!parsed) return []
    const { ms, unit } = parsed
    const { t } = ctx
    const [relative, weekday] = common(ms, ctx)
    return [
      {
        id: 'summary',
        label: t('time.summary'),
        run: () => `${formatLocal(ms)} · ${relativeTime(ms, ctx.now, ctx.locale)}`,
        inline: true,
      },
      { id: 'local', label: t('time.local'), run: () => formatLocal(ms) },
      { id: 'utc', label: t('time.utc'), run: () => `${formatUtc(ms)} UTC` },
      { id: 'iso', label: t('time.iso'), run: () => new Date(ms).toISOString() },
      { id: 'rfc2822', label: t('time.rfc2822'), run: () => rfc2822(ms) },
      relative,
      weekday,
      unit === 's'
        ? { id: 'unixMs', label: t('time.unixMs'), run: () => String(ms) }
        : { id: 'unixS', label: t('time.unixS'), run: () => String(Math.floor(ms / 1000)) },
    ]
  },
}

export const dateKind: Kind = {
  kind: 'date',

  detect(input) {
    if (input.length > 64) return 0
    return parseDate(input) === null ? 0 : 0.9
  },

  conversions(input, ctx): Conversion[] {
    const ms = parseDate(input)
    if (ms === null) return []
    const { t } = ctx
    const seconds = String(Math.floor(ms / 1000))
    return [
      {
        id: 'summary',
        label: t('time.summary'),
        run: () =>
          t('time.dateSummary', { seconds, relative: relativeTime(ms, ctx.now, ctx.locale) }),
        inline: true,
      },
      { id: 'unixS', label: t('time.unixS'), run: () => seconds },
      { id: 'unixMs', label: t('time.unixMs'), run: () => String(ms) },
      { id: 'local', label: t('time.local'), run: () => formatLocal(ms) },
      { id: 'iso', label: t('time.iso'), run: () => new Date(ms).toISOString() },
      ...ctx.settings.extraTimezones.map(
        (zone): Conversion => ({
          id: `zone:${zone}`,
          label: t('time.zone', { zone }),
          run: () => formatInZone(ms, zone),
        })
      ),
      ...common(ms, ctx),
    ]
  },
}
