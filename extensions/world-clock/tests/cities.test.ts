/* cspell:disable -- city names, station codes and Turkish fixtures. */
import { describe, it, expect } from 'vitest'
import { CityIndex, builtinCities, CITY_TO_TZ, cityKey } from '../utils/cities.ts'
import type { City } from '../types.ts'

const gw = (name: string, tz: string, code: string, country = ''): City => ({
  id: `${code}|${name}`,
  name,
  tz,
  code,
  country,
  source: 'gweather',
})

describe('built-in city fallback', () => {
  it('ports the CITY_TO_TZ map and adds Intl zones', () => {
    expect(CITY_TO_TZ['new york']).toBe('America/New_York')
    expect(CITY_TO_TZ.londra).toBe('Europe/London')
    const cities = builtinCities(['Asia/Tokyo', 'America/Argentina/Buenos_Aires', 'Etc/GMT+3'])
    const names = cities.map((c) => c.name)
    expect(names).toContain('Tokyo')
    expect(names).toContain('Buenos Aires')
    expect(names).not.toContain('GMT+3')
    expect(cities.every((c) => c.source === 'builtin')).toBe(true)
    expect(cities.find((c) => c.name === 'EST')?.tz).toBe('America/New_York')
  })
})

describe('CityIndex', () => {
  const index = new CityIndex([
    gw('London', 'America/Toronto', 'CYXU', 'Canada'),
    gw('London', 'Europe/London', 'EGLL', 'United Kingdom'),
    gw('Tokyo', 'Asia/Tokyo', 'RJTI', 'Japan'),
    gw('İstanbul', 'Europe/Istanbul', 'LTBA', 'Turkey'),
    gw('New York', 'America/New_York', 'KNYC', 'United States'),
    gw('York', 'Europe/London', 'EGXZ', 'United Kingdom'),
    ...builtinCities([]),
  ])

  it('searches diacritic-insensitively, exact and prefix first', () => {
    expect(index.search('istan')[0].name).toBe('İstanbul')
    expect(index.search('york').map((c) => c.name)).toEqual(['York', 'New York'])
    expect(index.search('')).toEqual([])
  })

  it('prefers the zone the alias table names for ambiguous cities', () => {
    expect(index.search('london')[0].tz).toBe('Europe/London')
  })

  it('prefers preferred (saved) ids', () => {
    const pref = new CityIndex(index.all, new Set(['CYXU|London']))
    expect(pref.search('london')[0].tz).toBe('America/Toronto')
  })

  it('finds cities in text with word boundaries and Turkish suffixes', () => {
    const m = index.findInText("3pm İstanbul'dan new york'a")
    expect(m.map((x) => [x.city.name, x.suffix])).toEqual([
      ['İstanbul', 'dan'],
      ['New York', 'a'],
    ])
    expect(index.findInText('tokyodrift')).toEqual([])
    // longest match wins: "new york" not "york"
    expect(index.findInText('new york').map((x) => x.city.name)).toEqual(['New York'])
  })

  it('resolves aliases from the built-in table (Turkish/Japanese names)', () => {
    expect(index.findInText('londra')[0].city.tz).toBe('Europe/London')
    expect(index.findInText('東京の時間')[0].city.tz).toBe('Asia/Tokyo')
  })

  it('builds stable keys', () => {
    expect(cityKey({ name: 'Tokyo', tz: 'Asia/Tokyo', code: 'RJTI' })).toBe('RJTI|Tokyo')
    expect(cityKey({ name: 'Tokyo', tz: 'Asia/Tokyo' })).toBe('Asia/Tokyo|Tokyo')
  })
})
