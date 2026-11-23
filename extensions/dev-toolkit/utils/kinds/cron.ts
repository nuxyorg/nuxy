// cspell:words normalises Vixie
import type { Conversion, ConversionContext, Kind } from '../../types.ts'

export interface CronField {
  /** As written. */
  raw: string
  /** Sorted, unique matching values. */
  values: number[]
  /** `*` (or `?`): no restriction. */
  any: boolean
  /** `*\/n`: every n from the start. */
  step: number | null
}

export interface CronExpr {
  /** The 5- or 6-field line after macro expansion. */
  source: string
  second: CronField | null
  minute: CronField
  hour: CronField
  dom: CronField
  month: CronField
  dow: CronField
  reboot: boolean
}

const MACROS: Record<string, string> = {
  '@yearly': '0 0 1 1 *',
  '@annually': '0 0 1 1 *',
  '@monthly': '0 0 1 * *',
  '@weekly': '0 0 * * 0',
  '@daily': '0 0 * * *',
  '@midnight': '0 0 * * *',
  '@hourly': '0 * * * *',
}

const MONTH_NAMES = [
  'JAN',
  'FEB',
  'MAR',
  'APR',
  'MAY',
  'JUN',
  'JUL',
  'AUG',
  'SEP',
  'OCT',
  'NOV',
  'DEC',
]
const DAY_NAMES = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']

interface Range {
  min: number
  max: number
  names?: string[]
  /** First name maps to this number. */
  nameBase?: number
}

const RANGES = {
  second: { min: 0, max: 59 },
  minute: { min: 0, max: 59 },
  hour: { min: 0, max: 23 },
  dom: { min: 1, max: 31 },
  month: { min: 1, max: 12, names: MONTH_NAMES, nameBase: 1 },
  dow: { min: 0, max: 7, names: DAY_NAMES, nameBase: 0 },
} satisfies Record<string, Range>

function atom(s: string, range: Range): number | null {
  if (/^\d+$/.test(s)) return Number(s)
  const i = range.names?.indexOf(s.toUpperCase()) ?? -1
  return i >= 0 ? i + (range.nameBase ?? 0) : null
}

function parseField(raw: string, range: Range, isDow = false): CronField | null {
  const values = new Set<number>()
  let step: number | null = null
  const any = raw === '*' || raw === '?'
  for (const part of raw.split(',')) {
    const m = /^([^/]+)(?:\/(\d+))?$/.exec(part)
    if (!m) return null
    const [, base, stepText] = m
    const by = stepText === undefined ? 1 : Number(stepText)
    if (by < 1) return null
    let lo: number
    let hi: number
    if (base === '*' || base === '?') {
      lo = range.min
      hi = isDow ? 6 : range.max
      if (stepText !== undefined && raw === part) step = by
    } else if (base.includes('-')) {
      const [a, b] = base.split('-')
      const x = atom(a, range)
      const y = atom(b, range)
      if (x === null || y === null || x > y) return null
      lo = x
      hi = y
    } else {
      const x = atom(base, range)
      if (x === null) return null
      lo = x
      hi = stepText === undefined ? x : range.max
    }
    if (lo < range.min || hi > range.max) return null
    for (let v = lo; v <= hi; v += by) values.add(isDow && v === 7 ? 0 : v)
  }
  return { raw, values: [...values].sort((a, b) => a - b), any, step }
}

export function parseCron(line: string): CronExpr | null {
  const trimmed = line.trim()
  if (trimmed.toLowerCase() === '@reboot') {
    const all = parseCron('* * * * *')!
    return { ...all, source: '@reboot', reboot: true }
  }
  const source = MACROS[trimmed.toLowerCase()] ?? trimmed
  const fields = source.split(/\s+/)
  if (fields.length !== 5 && fields.length !== 6) return null
  const withSeconds = fields.length === 6
  const [sec, min, hour, dom, month, dow] = withSeconds ? fields : [null, ...fields]
  const second = sec === null ? null : parseField(sec, RANGES.second)
  const parsed = {
    minute: parseField(min!, RANGES.minute),
    hour: parseField(hour!, RANGES.hour),
    dom: parseField(dom!, RANGES.dom),
    month: parseField(month!, RANGES.month),
    dow: parseField(dow!, RANGES.dow, true),
  }
  if ((withSeconds && !second) || Object.values(parsed).some((f) => !f)) return null
  return { source, second, reboot: false, ...(parsed as Record<keyof typeof parsed, CronField>) }
}

function dayMatches(expr: CronExpr, date: Date): boolean {
  const domOk = expr.dom.values.includes(date.getDate())
  const dowOk = expr.dow.values.includes(date.getDay())
  // Vixie cron: when both are restricted, either one matching is enough.
  if (!expr.dom.any && !expr.dow.any) return domOk || dowOk
  return domOk && dowOk
}

/** Searching this many days ahead finds a 29 February that exists. */
const SEARCH_DAYS = 8 * 366

/** The next `count` run times (epoch ms, local time) strictly after `from`. */
export function nextRuns(expr: CronExpr, from: number, count: number): number[] {
  if (expr.reboot) return []
  const runs: number[] = []
  const start = new Date(from)
  const seconds = expr.second?.values ?? [0]
  for (let day = 0; day < SEARCH_DAYS && runs.length < count; day++) {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + day)
    if (!expr.month.values.includes(date.getMonth() + 1) || !dayMatches(expr, date)) continue
    for (const h of expr.hour.values) {
      for (const m of expr.minute.values) {
        for (const s of seconds) {
          const at = new Date(date.getFullYear(), date.getMonth(), date.getDate(), h, m, s)
          // A local time skipped by a DST change normalises to another hour: skip it.
          if (at.getHours() !== h || at.getMinutes() !== m) continue
          const ms = at.getTime()
          if (ms <= from || runs.includes(ms)) continue
          runs.push(ms)
          if (runs.length === count) return runs
        }
      }
    }
  }
  return runs
}

const pad = (n: number) => String(n).padStart(2, '0')

function dayName(day: number, locale: string, style: 'long' | 'short' = 'long'): string {
  // 2023-01-01 was a Sunday.
  return new Date(Date.UTC(2023, 0, 1 + day)).toLocaleDateString(locale, {
    weekday: style,
    timeZone: 'UTC',
  })
}

function monthName(month: number, locale: string): string {
  return new Date(Date.UTC(2023, month - 1, 1)).toLocaleDateString(locale, {
    month: 'long',
    timeZone: 'UTC',
  })
}

function simpleRange(field: CronField): [number, number] | null {
  const m = /^(\w+)-(\w+)$/.exec(field.raw)
  if (!m || field.values.length < 2) return null
  return [field.values[0], field.values[field.values.length - 1]]
}

/** Plain-language explanation. */
export function explainCron(expr: CronExpr, ctx: ConversionContext): string {
  const { t, locale } = ctx
  if (expr.reboot) return t('cron.reboot')
  const list = (xs: Array<string | number>) => xs.join(t('cron.listSeparator'))
  const { minute, hour, dom, month, dow } = expr

  const fixedMinute = minute.values.length === 1 && !minute.any
  const fixedTime = fixedMinute && !hour.any && hour.step === null && hour.values.length <= 6
  let time: string
  const extra: string[] = []
  if (fixedTime) {
    time = t('cron.at', {
      time: list(hour.values.map((h) => `${pad(h)}:${pad(minute.values[0])}`)),
    })
  } else {
    if (minute.any) time = t('cron.everyMinute')
    else if (minute.step !== null) time = t('cron.everyNMinutes', { n: minute.step })
    else if (hour.any) time = t('cron.atMinutePastHour', { list: list(minute.values) })
    else time = t('cron.atMinute', { list: list(minute.values) })
    if (!hour.any) {
      const range = simpleRange(hour)
      if (range) {
        extra.push(t('cron.hourRange', { from: `${pad(range[0])}:00`, to: `${pad(range[1])}:59` }))
      } else if (hour.step !== null) {
        extra.push(t('cron.everyNHours', { n: hour.step }))
      } else {
        extra.push(t('cron.hourList', { list: list(hour.values) }))
      }
    }
  }
  if (expr.second && !(expr.second.values.length === 1 && expr.second.values[0] === 0)) {
    extra.unshift(t('cron.atSecond', { list: list(expr.second.values) }))
  }

  const dowRange = simpleRange(dow)
  const days = dowRange
    ? t('cron.dayRange', { from: dayName(dowRange[0], locale), to: dayName(dowRange[1], locale) })
    : list(dow.values.map((d) => dayName(d, locale)))

  const parts: string[] = []
  if (!dow.any && dom.any && fixedTime && extra.length === 0) {
    parts.push(t('cron.timeOnDays', { time, days }))
  } else {
    parts.push(time, ...extra)
    if (!dow.any && dom.any) parts.push(days)
  }
  if (!dom.any && dow.any) parts.push(t('cron.dom', { list: list(dom.values) }))
  if (!dom.any && !dow.any) parts.push(t('cron.domOrDow', { list: list(dom.values), days }))
  if (!month.any)
    parts.push(t('cron.months', { list: list(month.values.map((m) => monthName(m, locale))) }))
  return parts.join(t('cron.separator'))
}

function fieldLines(expr: CronExpr, ctx: ConversionContext): string {
  const { t, locale } = ctx
  const rows: Array<[string, CronField, (v: number) => string]> = [
    ...(expr.second
      ? [['second', expr.second, String] as [string, CronField, (v: number) => string]]
      : []),
    ['minute', expr.minute, String],
    ['hour', expr.hour, String],
    ['dom', expr.dom, String],
    ['month', expr.month, (m) => monthName(m, locale)],
    ['dow', expr.dow, (d) => dayName(d, locale)],
  ]
  return rows
    .map(([id, f, name]) => {
      const field = t(`cron.field.${id}`)
      return f.any
        ? t('cron.fieldAny', { field })
        : t('cron.fieldLine', {
            field,
            raw: f.raw,
            values: f.values.map(name).join(t('cron.listSeparator')),
          })
    })
    .join('\n')
}

const CRON_SYNTAX = /[*/,\-?]|[A-Z]{3}/i

export const cronKind: Kind = {
  kind: 'cron',

  detect(input) {
    if (input.length > 200) return 0
    if (input.startsWith('@')) return parseCron(input) ? 0.95 : 0
    const expr = parseCron(input)
    if (!expr) return 0
    return CRON_SYNTAX.test(input) ? 0.9 : 0.6
  },

  conversions(input, ctx): Conversion[] {
    const expr = parseCron(input)
    if (!expr) return []
    const { t, locale } = ctx
    const list: Conversion[] = [
      { id: 'explain', label: t('cron.explain'), run: () => explainCron(expr, ctx), inline: true },
    ]
    if (!expr.reboot) {
      const runs = nextRuns(expr, ctx.now, 5)
      if (runs.length === 0) {
        list.push({
          id: 'never',
          label: t('cron.never'),
          run: () => t('cron.neverDetail'),
          tone: 'error',
        })
      } else {
        list.push({
          id: 'next',
          label: t('cron.next'),
          run: () =>
            runs
              .map((ms) => {
                const d = new Date(ms)
                const time = `${pad(d.getHours())}:${pad(d.getMinutes())}${expr.second ? `:${pad(d.getSeconds())}` : ''}`
                return `${dayName(d.getDay(), locale, 'short')} ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${time}`
              })
              .join('\n'),
        })
      }
      list.push({ id: 'fields', label: t('cron.fields'), run: () => fieldLines(expr, ctx) })
    }
    if (!expr.dom.any && !expr.dow.any) {
      list.push({
        id: 'either',
        label: t('cron.either'),
        run: () => t('cron.eitherDetail'),
        tone: 'warning',
      })
    }
    return list
  },
}
