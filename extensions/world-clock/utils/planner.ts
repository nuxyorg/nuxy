// cspell:words İstanbul
import type { WorkClass } from '../types.ts'
import type { Place } from './query.ts'
import { formatTime, wallClock, zoneCityName } from './tz.ts'

type Translate = (key: string, vars?: Record<string, string | number>, count?: number) => string

/**
 * Working-hours class of the wall time in `tz`:
 * 09:00–18:00 work, 07:00–09:00 and 18:00–22:00 edge, otherwise off.
 */
export function workClass(at: Date | number, tz: string): WorkClass {
  const w = wallClock(at, tz)
  const m = w.hour * 60 + w.minute
  if (m >= 9 * 60 && m < 18 * 60) return 'work'
  if ((m >= 7 * 60 && m < 9 * 60) || (m >= 18 * 60 && m < 22 * 60)) return 'edge'
  return 'off'
}

/** `nuxy-tag` variant for a working-hours class. */
export function workTagVariant(c: WorkClass): 'green' | 'orange' | 'red' {
  return c === 'work' ? 'green' : c === 'edge' ? 'orange' : 'red'
}

/** Display name of a place (the local zone shows its city, e.g. "Istanbul"). */
export function placeLabel(place: Place): string {
  return place.kind === 'city' ? place.city.name : zoneCityName(place.tz)
}

/** `15:00 İstanbul = 21:00 Tokyo = 07:00 New York`. */
export function plannerCopyText(
  at: Date | number,
  places: Array<{ name: string; tz: string }>,
  locale: string,
  hour12: boolean | null
): string {
  return places.map((p) => `${formatTime(at, p.tz, locale, hour12)} ${p.name}`).join(' = ')
}

/** Offset between two zones in minutes → `+6 hours`, `-9:30 h`, `same time`. */
export function formatDiff(minutes: number, t: Translate): string {
  if (minutes === 0) return t('diff.same')
  const sign = minutes < 0 ? '-' : '+'
  const abs = Math.abs(minutes)
  if (abs % 60 === 0) return t('diff.hours', { sign, count: abs / 60 }, abs / 60)
  return t('diff.hm', { sign, h: Math.floor(abs / 60), mm: String(abs % 60).padStart(2, '0') })
}
