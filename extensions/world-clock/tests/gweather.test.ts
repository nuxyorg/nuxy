/* cspell:disable -- city names, station codes and Turkish fixtures. */
import { describe, it, expect } from 'vitest'
import { parseGWeatherOutput, matchGnomeLocation, GWEATHER_SCRIPT } from '../utils/gweather.ts'
import { CityIndex } from '../utils/cities.ts'
import fixture from './fixtures/gweather-cities.ts'

const stdout = JSON.stringify(fixture)

describe('GWeather helper output', () => {
  it('parses the helper JSON (captured from the real helper)', () => {
    const cities = parseGWeatherOutput(stdout)!
    expect(cities).toHaveLength(10)
    const tokyo = cities.find((c) => c.name === 'Tokyo')!
    expect(tokyo).toMatchObject({
      id: 'RJTI|Tokyo',
      tz: 'Asia/Tokyo',
      code: 'RJTI',
      country: 'Japan',
      source: 'gweather',
    })
    expect(tokyo.coords).toEqual([0.6219189843095486, 2.44084295891407])
  })

  it('drops invalid rows and rejects bad JSON', () => {
    expect(parseGWeatherOutput('nope')).toBeNull()
    expect(parseGWeatherOutput('{}')).toBeNull()
    expect(parseGWeatherOutput('[{"name":"X"},{"name":"Y","tz":"UTC"}]')).toHaveLength(1)
  })

  it('ranks the ambiguous London by the alias table', () => {
    const index = new CityIndex(parseGWeatherOutput(stdout)!)
    expect(index.search('london')[0].tz).toBe('Europe/London')
    expect(index.findInText('3pm london')[0].city.code).toBe('EGWU')
  })

  it('matches GNOME Clocks entries to catalog cities', () => {
    const cities = parseGWeatherOutput(stdout)!
    expect(matchGnomeLocation({ name: 'Tokyo', code: 'RJTI', coords: null }, cities)?.tz).toBe(
      'Asia/Tokyo'
    )
    // Unknown code/name: nearest by coordinates (close to Istanbul).
    expect(
      matchGnomeLocation({ name: 'Kadıköy', code: 'ZZZZ', coords: [0.7149, 0.5055] }, cities)?.code
    ).toBe('LTBA')
    expect(matchGnomeLocation({ name: 'Nowhere', code: '', coords: null }, cities)).toBeNull()
  })

  it('passes the query positionally, never inside the script', () => {
    expect(GWEATHER_SCRIPT).toContain('sys.argv[2]')
    expect(GWEATHER_SCRIPT).toContain("gi.require_version('GWeather', '4.0')")
  })
})
