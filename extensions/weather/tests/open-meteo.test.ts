// cspell:words Meteo Türkiye meteo precip generationtime
import { describe, it, expect } from 'vitest'
import {
  airQualityUrl,
  forecastUrl,
  geocodingUrl,
  parseAirQuality,
  parseForecast,
  parseGeocoding,
} from '../utils/open-meteo.ts'
import forecastFixture from './fixtures/forecast-istanbul.json'
import geocodingFixture from './fixtures/geocoding-ankara.json'
import aqiFixture from './fixtures/air-quality-istanbul.json'

describe('forecastUrl', () => {
  it('sends only rounded coordinates and the requested fields', () => {
    const url = new URL(forecastUrl(41.018611, 28.964722))
    expect(url.origin + url.pathname).toBe('https://api.open-meteo.com/v1/forecast')
    expect(url.searchParams.get('latitude')).toBe('41.02')
    expect(url.searchParams.get('longitude')).toBe('28.96')
    expect(url.searchParams.get('timezone')).toBe('auto')
    expect(url.searchParams.get('forecast_days')).toBe('7')
    expect(url.searchParams.get('current')).toContain('weather_code')
    expect(url.searchParams.get('current')).toContain('pressure_msl')
    expect(url.searchParams.get('current')).toContain('visibility')
    expect(url.searchParams.get('current')).toContain('dew_point_2m')
    expect(url.searchParams.get('current')).toContain('wind_gusts_10m')
    expect(url.searchParams.get('hourly')).toContain('precipitation_probability')
    expect(url.searchParams.get('hourly')).toContain('precipitation')
    expect(url.searchParams.get('daily')).toContain('sunrise')
    expect(url.searchParams.get('daily')).toContain('precipitation_sum')
    expect([...url.searchParams.keys()].sort()).toEqual(
      ['current', 'daily', 'forecast_days', 'hourly', 'latitude', 'longitude', 'timezone'].sort()
    )
  })
})

describe('airQualityUrl', () => {
  it('points at the air-quality host with rounded coordinates', () => {
    const url = new URL(airQualityUrl(41.018611, 28.964722))
    expect(url.origin + url.pathname).toBe('https://air-quality-api.open-meteo.com/v1/air-quality')
    expect(url.searchParams.get('latitude')).toBe('41.02')
    expect(url.searchParams.get('longitude')).toBe('28.96')
    expect(url.searchParams.get('current')).toContain('european_aqi')
    expect(url.searchParams.get('current')).toContain('pm2_5')
  })
})

describe('parseForecast (real Open-Meteo response)', () => {
  const f = parseForecast(forecastFixture)

  it('reads the current conditions', () => {
    expect(f.timezone).toBe('Europe/Istanbul')
    expect(f.utcOffsetSeconds).toBe(10800)
    expect(f.current).toEqual({
      time: '2026-11-10T22:15',
      temp: 11.5,
      feelsLike: 10.8,
      humidity: 89,
      windSpeed: 4.6,
      windDirection: 141,
      windGusts: 12.5,
      code: 3,
      isDay: false,
      precipitation: 0,
      uv: 0,
      pressure: 1013.2,
      visibility: 24000,
      dewPoint: 9.1,
    })
  })

  it('starts the hourly series at the current hour with precip amount', () => {
    expect(f.hourly[0]).toEqual({
      time: '2026-11-10T22:00',
      temp: 11.5,
      code: 2,
      precipProb: 0,
      precipMm: 0,
      isDay: false,
    })
    expect(f.hourly[1].time).toBe('2026-11-10T23:00')
    expect(f.hourly.length).toBe(48)
    expect(typeof f.hourly[0].precipMm).toBe('number')
  })

  it('reads seven days with precip sum', () => {
    expect(f.daily).toHaveLength(7)
    expect(f.daily[0]).toEqual({
      date: '2026-11-10',
      code: 80,
      max: 14,
      min: 10.1,
      precipProb: 98,
      precipSum: 12.3,
      sunrise: '2026-11-10T07:45',
      sunset: '2026-11-10T17:50',
      uvMax: 2.55,
    })
    expect(f.daily[6].date).toBe('2026-11-16')
  })

  it('rejects responses without the expected blocks', () => {
    expect(() => parseForecast({ error: true, reason: 'bad' })).toThrow(/bad/)
    expect(() => parseForecast({})).toThrow()
    expect(() => parseForecast(null)).toThrow()
  })

  it('tolerates null values inside series', () => {
    const copy = JSON.parse(JSON.stringify(forecastFixture))
    copy.daily.precipitation_probability_max[0] = null
    copy.daily.precipitation_sum[0] = null
    copy.current.uv_index = null
    copy.current.pressure_msl = null
    const parsed = parseForecast(copy)
    expect(parsed.daily[0].precipProb).toBe(0)
    expect(parsed.daily[0].precipSum).toBe(0)
    expect(parsed.current.uv).toBe(0)
    expect(parsed.current.pressure).toBe(0)
  })
})

describe('parseAirQuality', () => {
  it('reads European and US indices plus particulate matter', () => {
    expect(parseAirQuality(aqiFixture)).toEqual({
      european: 29,
      us: 50,
      pm25: 9.7,
      pm10: 13.8,
      co: 208,
      no2: 9.4,
      so2: 7.1,
      o3: 52,
    })
  })

  it('returns null on error or missing current', () => {
    expect(parseAirQuality({ error: true, reason: 'nope' })).toBeNull()
    expect(parseAirQuality({})).toBeNull()
    expect(parseAirQuality(null)).toBeNull()
  })
})

describe('geocoding', () => {
  it('builds the search URL with the language', () => {
    const url = new URL(geocodingUrl('ankara', 'tr-TR'))
    expect(url.origin + url.pathname).toBe('https://geocoding-api.open-meteo.com/v1/search')
    expect(url.searchParams.get('name')).toBe('ankara')
    expect(url.searchParams.get('language')).toBe('tr')
    expect(url.searchParams.get('count')).toBe('8')
  })

  it('parses results into locations', () => {
    const results = parseGeocoding(geocodingFixture)
    expect(results[0]).toEqual({
      id: '39.9199,32.8543',
      name: 'Ankara',
      lat: 39.91987,
      lon: 32.85427,
      country: 'Ankara, Turkey',
      timezone: 'Europe/Istanbul',
    })
    expect(results[1].country).toBe('Niger')
  })

  it('returns [] when there are no results', () => {
    expect(parseGeocoding({ generationtime_ms: 1 })).toEqual([])
    expect(parseGeocoding(null)).toEqual([])
  })
})
