// cspell:words Meteo precip
/**
 * Open-Meteo (no API key). The forecast request carries only rounded coordinates.
 */
import type { AirQuality, DailyPoint, Forecast, HourlyPoint, WeatherLocation } from '../types.ts'
import { locationId } from './format.ts'

export const FORECAST_ENDPOINT = 'https://api.open-meteo.com/v1/forecast'
export const AIR_QUALITY_ENDPOINT = 'https://air-quality-api.open-meteo.com/v1/air-quality'
export const GEOCODING_ENDPOINT = 'https://geocoding-api.open-meteo.com/v1/search'

/** Hours of the hourly series kept after the current hour. */
const HOURLY_KEEP = 48

const CURRENT_FIELDS = [
  'temperature_2m',
  'apparent_temperature',
  'relative_humidity_2m',
  'is_day',
  'weather_code',
  'wind_speed_10m',
  'wind_direction_10m',
  'wind_gusts_10m',
  'precipitation',
  'uv_index',
  'pressure_msl',
  'visibility',
  'dew_point_2m',
]
const HOURLY_FIELDS = [
  'temperature_2m',
  'weather_code',
  'precipitation_probability',
  'precipitation',
  'is_day',
]
const DAILY_FIELDS = [
  'weather_code',
  'temperature_2m_max',
  'temperature_2m_min',
  'precipitation_probability_max',
  'precipitation_sum',
  'sunrise',
  'sunset',
  'uv_index_max',
]
const AIR_QUALITY_FIELDS = [
  'european_aqi',
  'us_aqi',
  'pm2_5',
  'pm10',
  'carbon_monoxide',
  'nitrogen_dioxide',
  'sulphur_dioxide',
  'ozone',
]

/** Coordinates are rounded to 2 decimals (~1 km): enough for weather, less precise for privacy. */
export function roundCoord(n: number): string {
  return n.toFixed(2)
}

export function forecastUrl(lat: number, lon: number): string {
  const params = new URLSearchParams({
    latitude: roundCoord(lat),
    longitude: roundCoord(lon),
    current: CURRENT_FIELDS.join(','),
    hourly: HOURLY_FIELDS.join(','),
    daily: DAILY_FIELDS.join(','),
    timezone: 'auto',
    forecast_days: '7',
  })
  return `${FORECAST_ENDPOINT}?${params.toString()}`
}

export function airQualityUrl(lat: number, lon: number): string {
  const params = new URLSearchParams({
    latitude: roundCoord(lat),
    longitude: roundCoord(lon),
    current: AIR_QUALITY_FIELDS.join(','),
  })
  return `${AIR_QUALITY_ENDPOINT}?${params.toString()}`
}

export function geocodingUrl(query: string, locale: string): string {
  const params = new URLSearchParams({
    name: query,
    count: '8',
    language: (locale.split(/[-_]/)[0] || 'en').toLowerCase(),
    format: 'json',
  })
  return `${GEOCODING_ENDPOINT}?${params.toString()}`
}

type Json = Record<string, unknown>

function obj(v: unknown, what: string): Json {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(`Missing ${what}`)
  return v as Json
}

function arr(block: Json, key: string): unknown[] {
  const v = block[key]
  if (!Array.isArray(v)) throw new Error(`Missing ${key}`)
  return v
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

/** True when a cached forecast has the fields this build expects. */
export function hasCurrentSchema(forecast: Forecast): boolean {
  const c = forecast.current
  return (
    typeof c?.pressure === 'number' &&
    typeof c?.visibility === 'number' &&
    typeof c?.dewPoint === 'number' &&
    typeof c?.windGusts === 'number' &&
    typeof forecast.hourly[0]?.precipMm === 'number' &&
    typeof forecast.daily[0]?.precipSum === 'number'
  )
}

export function parseForecast(json: unknown): Forecast {
  const root = obj(json, 'response')
  if (root.error) throw new Error(str(root.reason) || 'Open-Meteo error')
  const c = obj(root.current, 'current')
  const h = obj(root.hourly, 'hourly')
  const d = obj(root.daily, 'daily')

  const current = {
    time: str(c.time),
    temp: num(c.temperature_2m),
    feelsLike: num(c.apparent_temperature),
    humidity: num(c.relative_humidity_2m),
    windSpeed: num(c.wind_speed_10m),
    windDirection: num(c.wind_direction_10m),
    windGusts: num(c.wind_gusts_10m),
    code: num(c.weather_code),
    isDay: c.is_day === 1,
    precipitation: num(c.precipitation),
    uv: num(c.uv_index),
    pressure: num(c.pressure_msl),
    visibility: num(c.visibility),
    dewPoint: num(c.dew_point_2m),
  }

  const hTimes = arr(h, 'time').map(str)
  const hTemp = arr(h, 'temperature_2m')
  const hCode = arr(h, 'weather_code')
  const hProb = arr(h, 'precipitation_probability')
  const hPrecip = arr(h, 'precipitation')
  const hDay = arr(h, 'is_day')
  const hourKey = `${current.time.slice(0, 13)}:00`
  const start = Math.max(0, hTimes.indexOf(hourKey))
  const hourly: HourlyPoint[] = []
  for (let i = start; i < hTimes.length && hourly.length < HOURLY_KEEP; i++) {
    hourly.push({
      time: hTimes[i],
      temp: num(hTemp[i]),
      code: num(hCode[i]),
      precipProb: num(hProb[i]),
      precipMm: num(hPrecip[i]),
      isDay: hDay[i] === 1,
    })
  }

  const dTimes = arr(d, 'time').map(str)
  const daily: DailyPoint[] = dTimes.map((date, i) => ({
    date,
    code: num(arr(d, 'weather_code')[i]),
    max: num(arr(d, 'temperature_2m_max')[i]),
    min: num(arr(d, 'temperature_2m_min')[i]),
    precipProb: num(arr(d, 'precipitation_probability_max')[i]),
    precipSum: num(arr(d, 'precipitation_sum')[i]),
    sunrise: str(arr(d, 'sunrise')[i]),
    sunset: str(arr(d, 'sunset')[i]),
    uvMax: num(arr(d, 'uv_index_max')[i]),
  }))

  return {
    timezone: str(root.timezone),
    utcOffsetSeconds: num(root.utc_offset_seconds),
    current,
    hourly,
    daily,
  }
}

export function parseAirQuality(json: unknown): AirQuality | null {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return null
  const root = json as Json
  if (root.error) return null
  const c = root.current
  if (!c || typeof c !== 'object' || Array.isArray(c)) return null
  const cur = c as Json
  return {
    european: num(cur.european_aqi),
    us: num(cur.us_aqi),
    pm25: num(cur.pm2_5),
    pm10: num(cur.pm10),
    co: num(cur.carbon_monoxide),
    no2: num(cur.nitrogen_dioxide),
    so2: num(cur.sulphur_dioxide),
    o3: num(cur.ozone),
  }
}

export function parseGeocoding(json: unknown): WeatherLocation[] {
  if (!json || typeof json !== 'object') return []
  const results = (json as Json).results
  if (!Array.isArray(results)) return []
  const out: WeatherLocation[] = []
  for (const r of results as Json[]) {
    const lat = r.latitude
    const lon = r.longitude
    const name = str(r.name)
    if (typeof lat !== 'number' || typeof lon !== 'number' || !name) continue
    const admin = str(r.admin1)
    const country = str(r.country)
    // Region + country tell same-named cities apart.
    const place = [admin, country].filter(Boolean)
    out.push({
      id: locationId(lat, lon),
      name,
      lat,
      lon,
      ...(place.length ? { country: place.join(', ') } : {}),
      ...(str(r.timezone) ? { timezone: str(r.timezone) } : {}),
    })
  }
  return out
}
