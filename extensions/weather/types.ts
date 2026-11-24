// cspell:words gweather meteo precip
/** Temperature unit used for display. Data is always fetched in °C. */
export type TempUnit = 'c' | 'f'

/** `units` setting: `auto` follows GNOME (`org.gnome.GWeather4 temperature-unit`), then the locale. */
export type UnitsSetting = 'auto' | TempUnit

/** A saved location or a city search result. Coordinates are in degrees. */
export interface WeatherLocation {
  /** Stable id derived from the coordinates (see `locationId`). */
  id: string
  name: string
  lat: number
  lon: number
  /** Country (and region, when known) for the subtitle. */
  country?: string
  /** IANA time zone, when known. */
  timezone?: string
  /**
   * Serialized GWeather location (GVariant text, `(uint32 2, <(...)>)`), kept so
   * GNOME Weather entries round-trip unchanged when the list is written back.
   */
  variant?: string
}

export interface CurrentConditions {
  /** Location wall time, `YYYY-MM-DDTHH:MM`. */
  time: string
  /** °C */
  temp: number
  /** °C */
  feelsLike: number
  /** % */
  humidity: number
  /** km/h */
  windSpeed: number
  /** Degrees, meteorological (where the wind comes from). */
  windDirection: number
  /** km/h */
  windGusts: number
  /** WMO weather code. */
  code: number
  isDay: boolean
  /** mm */
  precipitation: number
  uv: number
  /** hPa (mean sea level). */
  pressure: number
  /** metres */
  visibility: number
  /** °C */
  dewPoint: number
}

export interface HourlyPoint {
  /** Location wall time, `YYYY-MM-DDTHH:00`. */
  time: string
  temp: number
  code: number
  /** Precipitation probability, %. */
  precipProb: number
  /** Precipitation amount, mm. */
  precipMm: number
  isDay: boolean
}

export interface DailyPoint {
  /** `YYYY-MM-DD` in the location's time zone. */
  date: string
  code: number
  max: number
  min: number
  precipProb: number
  /** Total precipitation for the day, mm. */
  precipSum: number
  /** Location wall time. */
  sunrise: string
  sunset: string
  uvMax: number
}

/** Open-Meteo air-quality `current` block (optional on a forecast). */
export interface AirQuality {
  /** European AQI (0–100+). */
  european: number
  /** US AQI. */
  us: number
  /** µg/m³ */
  pm25: number
  pm10: number
  co: number
  no2: number
  so2: number
  o3: number
}

export interface Forecast {
  timezone: string
  utcOffsetSeconds: number
  current: CurrentConditions
  /** Hourly points starting at the current hour. */
  hourly: HourlyPoint[]
  /** Daily points starting today (location time). */
  daily: DailyPoint[]
  /** Present when the air-quality request succeeded. */
  airQuality?: AirQuality
}

/** One cached forecast (`cache.json` in `core.storage`). */
export interface CacheEntry {
  fetchedAt: number
  forecast: Forecast
}

export type ForecastCache = Record<string, CacheEntry>

export interface ForecastResult {
  forecast: Forecast
  /** Epoch ms of the fetch that produced `forecast`. */
  fetchedAt: number
  /** True when the refresh failed and older cached data is returned. */
  stale: boolean
  /** Why the refresh failed (only with `stale`). */
  error?: string
}

// ── IPC payloads ──────────────────────────────────────────────────────────────

export interface EvalPayload {
  text?: string
  glance?: boolean
}

export interface WeatherEvalItem {
  id: string
  title: string
  /** Short form of `title` for the compact status-bar glance (e.g. `21°`). */
  glanceShort?: string
  subtitle?: string
  value?: string
  icon?: string
  confidence?: number
  execute?: { channel: string; payload?: unknown }
}

export interface OpenPayload {
  query?: string
}

export interface OpenToolResult {
  toolId: string
  query: string
}

export interface StateResult {
  locations: WeatherLocation[]
  /** Resolved display unit (setting, GNOME, locale). */
  units: TempUnit
  /** Whether changes are written back to `org.gnome.Weather locations`. */
  synced: boolean
}

export interface ForecastPayload {
  location?: Pick<WeatherLocation, 'lat' | 'lon'>
  force?: boolean
}

export interface SearchPayload {
  query?: string
}

export interface SearchResult {
  results: WeatherLocation[]
  source: 'gweather' | 'open-meteo' | 'none'
}

export interface AddPayload {
  location?: WeatherLocation
}

export interface RemovePayload {
  ids?: string[]
}

export interface MovePayload {
  id?: string
  delta?: number
}

export interface SetDefaultPayload {
  id?: string
}
