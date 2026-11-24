// cspell:words Türkiye meteo İstanbul
import { describe, it, expect } from 'vitest'
import {
  aqiBand,
  compassPoint,
  dayBar,
  formatPrecipMm,
  formatPressure,
  formatTemp,
  formatVisibility,
  formatWallTime,
  formatWeekday,
  hourlyStrip,
  locationId,
  matchesLocation,
  osmMapUrl,
  resolveAutoUnits,
  toUnit,
  weekRange,
} from '../utils/format.ts'
import { parseForecast } from '../utils/open-meteo.ts'
import fixture from './fixtures/forecast-istanbul.json'

const forecast = parseForecast(fixture)

describe('units', () => {
  it('converts and formats temperatures', () => {
    expect(toUnit(20, 'c')).toBe(20)
    expect(toUnit(20, 'f')).toBe(68)
    expect(formatTemp(17.6, 'c')).toBe('18°')
    expect(formatTemp(-0.4, 'c')).toBe('0°')
    expect(formatTemp(0, 'f')).toBe('32°')
  })

  it('resolves automatic units from GNOME, then the locale region', () => {
    expect(resolveAutoUnits('fahrenheit', 'tr')).toBe('f')
    expect(resolveAutoUnits('centigrade', 'en-US')).toBe('c')
    expect(resolveAutoUnits('default', 'en-US')).toBe('f')
    expect(resolveAutoUnits(null, 'en')).toBe('c')
    expect(resolveAutoUnits(null, 'tr-TR')).toBe('c')
  })
})

describe('location helpers', () => {
  it('builds ids from coordinates', () => {
    expect(locationId(41.018611, 28.964722)).toBe('41.0186,28.9647')
  })

  it('matches names diacritic-insensitively by word prefix', () => {
    const loc = { id: '1', name: 'İstanbul', lat: 0, lon: 0, country: 'Türkiye' }
    expect(matchesLocation(loc, 'ist')).toBe(true)
    expect(matchesLocation(loc, 'ISTANBUL')).toBe(true)
    expect(matchesLocation(loc, 'turk')).toBe(true)
    expect(matchesLocation(loc, 'ank')).toBe(false)
    expect(matchesLocation(loc, '')).toBe(true)
    expect(matchesLocation({ ...loc, name: 'New York' }, 'york')).toBe(true)
  })

  it('names the compass point of a wind direction', () => {
    expect(compassPoint(0)).toBe('N')
    expect(compassPoint(141)).toBe('SE')
    expect(compassPoint(350)).toBe('N')
    expect(compassPoint(270)).toBe('W')
  })
})

describe('hourly strip', () => {
  it('takes 8 points every 3 hours by default', () => {
    const strip = hourlyStrip(forecast)
    expect(strip).toHaveLength(8)
    expect(strip.map((h) => h.time.slice(11, 13))).toEqual([
      '22',
      '01',
      '04',
      '07',
      '10',
      '13',
      '16',
      '19',
    ])
  })

  it('takes every hour for @hourly', () => {
    expect(hourlyStrip(forecast, 1)).toHaveLength(24)
  })
})

describe('daily bar', () => {
  it('spans the week range', () => {
    const range = weekRange(forecast.daily)
    expect(range).toEqual({ min: 8.3, max: 20.9 })
    const bar = dayBar(forecast.daily[0], range)
    expect(bar.left).toBeCloseTo(((10.1 - 8.3) / 12.6) * 100, 5)
    expect(bar.width).toBeCloseTo(((14 - 10.1) / 12.6) * 100, 5)
  })

  it('handles a flat week', () => {
    const day = { ...forecast.daily[0], min: 10, max: 10 }
    expect(dayBar(day, { min: 10, max: 10 })).toEqual({ left: 0, width: 100 })
  })
})

describe('wall-time formatting', () => {
  it('formats location wall times without shifting time zones', () => {
    expect(formatWallTime('2026-11-10T07:45', 'en-GB')).toBe('07:45')
    expect(formatWallTime('2026-11-10T22:00', 'tr')).toBe('22:00')
  })

  it('formats weekdays', () => {
    expect(formatWeekday('2026-11-10', 'en')).toBe('Tue')
    expect(formatWeekday('2026-11-11', 'tr')).toBe('Çar')
  })
})

describe('extended condition formatting', () => {
  it('formats pressure, visibility and precip amount', () => {
    expect(formatPressure(1013.2)).toBe('1013 hPa')
    expect(formatVisibility(24000)).toBe('24 km')
    expect(formatVisibility(800)).toBe('800 m')
    expect(formatPrecipMm(0)).toBe('0 mm')
    expect(formatPrecipMm(1.4)).toBe('1.4 mm')
  })

  it('maps European AQI to a band key', () => {
    expect(aqiBand(10)).toBe('good')
    expect(aqiBand(29)).toBe('fair')
    expect(aqiBand(55)).toBe('moderate')
    expect(aqiBand(70)).toBe('poor')
    expect(aqiBand(90)).toBe('veryPoor')
    expect(aqiBand(120)).toBe('extremelyPoor')
  })

  it('builds an OpenStreetMap URL for a location', () => {
    expect(osmMapUrl(41.02, 28.96)).toBe(
      'https://www.openstreetmap.org/?mlat=41.02&mlon=28.96#map=11/41.02/28.96'
    )
  })
})
