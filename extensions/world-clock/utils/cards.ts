import type { City, EvalItem, SavedCity } from '../types.ts'
import type { InlineQuery, Place } from './query.ts'
import { formatDiff, placeLabel } from './planner.ts'
import {
  calendarDayDiff,
  formatTime,
  formatWeekday,
  isDaytime,
  offsetMinutes,
  zoneCityName,
} from './tz.ts'

type Translate = (key: string, vars?: Record<string, string | number>, count?: number) => string

export interface CardContext {
  t: Translate
  locale: string
  hour12: boolean | null
  localTz: string
  now: Date | number
}

const EXT_ID = 'com.nuxy.world-clock'

function tzOf(place: Place): string {
  return place.kind === 'city' ? place.city.tz : place.tz
}

function dayLabel(at: Date | number, tz: string, refTz: string, t: Translate): string {
  const d = calendarDayDiff(at, tz, refTz)
  return d > 0 ? t('day.tomorrow') : d < 0 ? t('day.yesterday') : ''
}

function diffLabel(at: Date | number, tz: string, refTz: string, t: Translate): string {
  return formatDiff(offsetMinutes(at, tz) - offsetMinutes(at, refTz), t)
}

/** Weekday, plus "tomorrow"/"yesterday" when the date differs from the reference zone. */
function weekdayLabel(at: Date | number, tz: string, refTz: string, ctx: CardContext): string {
  const day = dayLabel(at, tz, refTz, ctx.t)
  const weekday = formatWeekday(at, tz, ctx.locale)
  return day ? `${weekday} (${day})` : weekday
}

export function clockCard(city: City, ctx: CardContext): EvalItem {
  const { now, localTz, t } = ctx
  const time = formatTime(now, city.tz, ctx.locale, ctx.hour12)
  // Weekday · diff only — the section header names the provider; IANA zones crowd the card.
  const title = [weekdayLabel(now, city.tz, localTz, ctx), diffLabel(now, city.tz, localTz, t)]
    .filter(Boolean)
    .join(' · ')
  return {
    id: `${EXT_ID}:clock`,
    title,
    value: `${city.name} ${time}`,
    icon: isDaytime(now, city.tz) ? 'sun' : 'moon',
    confidence: 0.9,
    toolQuery: city.name,
  }
}

export function convertCard(
  q: Extract<InlineQuery, { kind: 'convert' }>,
  ctx: CardContext
): EvalItem {
  const { t } = ctx
  const fromTz = tzOf(q.source)
  const toTz = tzOf(q.target)
  const to = placeLabel(q.target)
  return {
    id: `${EXT_ID}:convert`,
    title: t('card.convertTitle', {
      fromTime: formatTime(q.at, fromTz, ctx.locale, ctx.hour12),
      from: placeLabel(q.source),
      to,
      weekday: weekdayLabel(q.at, toTz, fromTz, ctx),
      diff: diffLabel(q.at, toTz, fromTz, t),
    }),
    value: `${to} ${formatTime(q.at, toTz, ctx.locale, ctx.hour12)}`,
    icon: 'clock',
    confidence: 0.95,
  }
}

const LIST_CARD_MAX = 4

export function listCard(cities: SavedCity[], ctx: CardContext): EvalItem {
  const { now, localTz, t } = ctx
  const localName = zoneCityName(localTz)
  const localTime = formatTime(now, localTz, ctx.locale, ctx.hour12)
  const weekday = formatWeekday(now, localTz, ctx.locale)
  if (cities.length === 0) {
    return {
      id: `${EXT_ID}:list`,
      title: `${weekday} · ${localTz}`,
      value: `${localName} ${localTime}`,
      icon: 'clock',
      confidence: 0.8,
    }
  }
  return {
    id: `${EXT_ID}:list`,
    title: t('card.listTitle', { name: localName, time: localTime, weekday }),
    value: cities
      .slice(0, LIST_CARD_MAX)
      .map((c) => `${c.name} ${formatTime(now, c.tz, ctx.locale, ctx.hour12)}`)
      .join(' · '),
    icon: 'clock',
    confidence: 0.8,
  }
}

/** Home glance: the first saved city ("Tokyo 21:32"); nothing without cities. */
export function glanceItems(cities: SavedCity[], ctx: CardContext): EvalItem[] {
  const city = cities[0]
  if (!city) return []
  const time = formatTime(ctx.now, city.tz, ctx.locale, ctx.hour12)
  return [
    {
      id: EXT_ID,
      title: `${city.name} ${time}`,
      glanceShort: time,
      subtitle: `${city.tz} · ${diffLabel(ctx.now, city.tz, ctx.localTz, ctx.t)}`,
    },
  ]
}

export function buildCard(q: InlineQuery, cities: SavedCity[], ctx: CardContext): EvalItem {
  if (q.kind === 'clock') return clockCard(q.city, ctx)
  if (q.kind === 'convert') return convertCard(q, ctx)
  return listCard(cities, ctx)
}
