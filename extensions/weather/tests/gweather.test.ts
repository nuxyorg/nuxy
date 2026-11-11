// cspell:words Ankeny GWEATHER LTAC gweather
import { describe, it, expect } from 'vitest'
import { GWEATHER_SCRIPT, gweatherArgs, parseGWeatherOutput } from '../utils/gweather.ts'

/** Real helper output for `ank` (trimmed to two cities). */
const OUTPUT = JSON.stringify([
  {
    name: 'Ankara',
    country: 'Turkey',
    lat: 40.116667,
    lon: 32.983333,
    tz: 'Europe/Istanbul',
    variant:
      "(uint32 2, <('Ankara', 'LTAC', true, [(0.70016792407615602, 0.57566775913169888)], [(0.70016792407615602, 0.57566775913169888)])>)",
  },
  {
    name: 'Ankeny',
    country: 'United States',
    lat: 41.72971,
    lon: -93.605773,
    tz: 'America/Chicago',
    variant: '',
  },
])

describe('gweather helper', () => {
  it('runs python isolated with the query as a positional argument', () => {
    const args = gweatherArgs("ank'; rm -rf /")
    expect(args[0]).toBe('-I')
    expect(args[1]).toBe('-c')
    expect(args[2]).toBe(GWEATHER_SCRIPT)
    expect(args.slice(3)).toEqual(['--', "ank'; rm -rf /"])
    expect(GWEATHER_SCRIPT).toContain("gi.require_version('GWeather', '4.0')")
    expect(GWEATHER_SCRIPT).toContain('sys.argv')
  })

  it('parses the JSON output into locations', () => {
    const res = parseGWeatherOutput(OUTPUT)
    expect(res).toHaveLength(2)
    expect(res[0]).toEqual({
      id: '40.1167,32.9833',
      name: 'Ankara',
      lat: 40.116667,
      lon: 32.983333,
      country: 'Turkey',
      timezone: 'Europe/Istanbul',
      variant: expect.stringContaining("'LTAC'"),
    })
    expect(res[1].variant).toBeUndefined()
  })

  it('returns [] on garbage', () => {
    expect(parseGWeatherOutput('Traceback ...')).toEqual([])
    expect(parseGWeatherOutput('{}')).toEqual([])
  })
})
