import { foldDiacritics } from '@nuxyorg/core'
import type { DailyPoint, Forecast, HourlyPoint, TempUnit, WeatherLocation } from '../types.ts'

export function toUnit(celsius: number, unit: TempUnit): number {
  return unit === 'f' ? (celsius * 9) / 5 + 32 : celsius
}

/** `18°` — rounded, `-0` shown as `0`. */
export function formatTemp(celsius: number, unit: TempUnit): string {
  const n = Math.round(toUnit(celsius, unit))
  return `${n === 0 ? 0 : n}°`
}

/** Regions that use Fahrenheit. */
const FAHRENHEIT_REGIONS = new Set(['US', 'LR', 'MM', 'BS', 'BZ', 'KY', 'PW', 'FM', 'MH'])

/**
 * `auto` units: GNOME's `org.gnome.GWeather4 temperature-unit` when it is set
 * explicitly, else the region of the active locale, else Celsius.
 */
export function resolveAutoUnits(gnomeUnit: string | null, locale: string): TempUnit {
  if (gnomeUnit === 'fahrenheit') return 'f'
  if (gnomeUnit === 'centigrade') return 'c'
  let region = ''
  try {
    region = new Intl.Locale(locale).region ?? ''
  } catch {
    region = ''
  }
  return FAHRENHEIT_REGIONS.has(region) ? 'f' : 'c'
}

/** Stable id from coordinates (4 decimals ≈ 11 m). */
export function locationId(lat: number, lon: number): string {
  return `${lat.toFixed(4)},${lon.toFixed(4)}`
}

/** Diacritic-insensitive word-prefix match on name and country. */
export function matchesLocation(loc: WeatherLocation, text: string): boolean {
  const q = foldDiacritics(text.trim())
  if (!q) return true
  const hay = foldDiacritics(`${loc.name} ${loc.country ?? ''}`)
  if (hay.startsWith(q)) return true
  return hay.split(/[\s,()-]+/).some((word) => word.startsWith(q))
}

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']

/** 8-point compass name for a wind direction in degrees. */
export function compassPoint(deg: number): string {
  const idx = Math.round((((deg % 360) + 360) % 360) / 45) % 8
  return COMPASS[idx]
}

/** Next 24 hours: every `step` hours starting at the current hour. */
export function hourlyStrip(forecast: Forecast, step = 3): HourlyPoint[] {
  const out: HourlyPoint[] = []
  for (let i = 0; i < 24 && i < forecast.hourly.length; i += step) out.push(forecast.hourly[i])
  return out
}

export interface TempRange {
  min: number
  max: number
}

export function weekRange(days: DailyPoint[]): TempRange {
  if (days.length === 0) return { min: 0, max: 0 }
  return {
    min: Math.min(...days.map((d) => d.min)),
    max: Math.max(...days.map((d) => d.max)),
  }
}

/** Low–high bar geometry in % of the week's range. */
export function dayBar(day: DailyPoint, range: TempRange): { left: number; width: number } {
  const span = range.max - range.min
  if (span <= 0) return { left: 0, width: 100 }
  return {
    left: ((day.min - range.min) / span) * 100,
    width: ((day.max - day.min) / span) * 100,
  }
}

/** Parses `YYYY-MM-DD[THH:MM]` as a UTC instant so formatting with `timeZone: 'UTC'` shows the wall time. */
function wallDate(value: string): Date {
  const [date, time = '00:00'] = value.split('T')
  const [y, m, d] = date.split('-').map(Number)
  const [hh, mm] = time.split(':').map(Number)
  return new Date(Date.UTC(y, m - 1, d, hh || 0, mm || 0))
}

/** `07:45` — a location wall time in 24-hour (or locale) format. */
export function formatWallTime(value: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'UTC',
  }).format(wallDate(value))
}

/** Short weekday of a `YYYY-MM-DD` date. */
export function formatWeekday(
  date: string,
  locale: string,
  style: 'short' | 'long' = 'short'
): string {
  return new Intl.DateTimeFormat(locale, { weekday: style, timeZone: 'UTC' })
    .format(wallDate(date))
    .replace(/\.$/, '')
}

/** `HH:MM` of an epoch in the viewer's time zone (for "updated at"). */
export function formatClock(epochMs: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(epochMs))
}

/** `1013 hPa` — mean sea level pressure. */
export function formatPressure(hPa: number): string {
  return `${Math.round(hPa)} hPa`
}

/** Metres under 1 km stay as `m`; otherwise kilometres. */
export function formatVisibility(metres: number): string {
  if (metres >= 1000) return `${Math.round(metres / 1000)} km`
  return `${Math.round(metres)} m`
}

/** `1.4 mm` — one decimal when needed. */
export function formatPrecipMm(mm: number): string {
  const n = Math.round(mm * 10) / 10
  return `${Number.isInteger(n) ? n : n.toFixed(1)} mm`
}

/** European AQI band key for i18n (`detail.aqi.good`, …). */
export type AqiBand = 'good' | 'fair' | 'moderate' | 'poor' | 'veryPoor' | 'extremelyPoor'

export function aqiBand(european: number): AqiBand {
  if (european < 20) return 'good'
  if (european < 40) return 'fair'
  if (european < 60) return 'moderate'
  if (european < 80) return 'poor'
  if (european < 100) return 'veryPoor'
  return 'extremelyPoor'
}

/** OpenStreetMap pin for a location (opened via `core.shell.open`). */
export function osmMapUrl(lat: number, lon: number): string {
  const la = lat.toFixed(2)
  const lo = lon.toFixed(2)
  return `https://www.openstreetmap.org/?mlat=${la}&mlon=${lo}#map=11/${la}/${lo}`
}
