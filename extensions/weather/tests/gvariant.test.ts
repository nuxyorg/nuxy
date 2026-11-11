// cspell:words Brien LTBA gsettings gvariant
import { describe, it, expect } from 'vitest'
import {
  degToRad,
  parseGnomeLocations,
  parseGVariant,
  quoteGVariantString,
  radToDeg,
  serializeGnomeLocations,
  serializeLocation,
} from '../utils/gvariant.ts'
import type { WeatherLocation } from '../types.ts'

/** Real `gsettings get org.gnome.Weather locations` output. */
const ISTANBUL_RAW =
  "[<(uint32 2, <('Istanbul', 'LTBA', true, [(0.71500322271810779, 0.50294571860079684)], [(0.71590981654476371, 0.505529765824837)])>)>]"
const ISTANBUL_VARIANT =
  "(uint32 2, <('Istanbul', 'LTBA', true, [(0.71500322271810779, 0.50294571860079684)], [(0.71590981654476371, 0.505529765824837)])>)"

describe('radian/degree conversion', () => {
  it('converts both ways', () => {
    expect(radToDeg(Math.PI)).toBe(180)
    expect(degToRad(90)).toBeCloseTo(Math.PI / 2)
    expect(radToDeg(0.71590981654476371)).toBeCloseTo(41.0186, 3)
    expect(radToDeg(0.505529765824837)).toBeCloseTo(28.9647, 3)
  })
})

describe('parseGVariant', () => {
  it('parses scalars, strings, tuples, arrays and variants', () => {
    expect(parseGVariant("('a', 1.5, true, false)")).toEqual(['a', 1.5, true, false])
    expect(parseGVariant('[1, -2, 3e2]')).toEqual([1, -2, 300])
    expect(parseGVariant('<uint32 7>')).toEqual({ variant: 7 })
    expect(parseGVariant('@av []')).toEqual([])
    expect(parseGVariant('"double \\"quoted\\""')).toBe('double "quoted"')
    expect(parseGVariant("'it\\'s'")).toBe("it's")
  })

  it('throws on malformed input', () => {
    expect(() => parseGVariant("[<('a'")).toThrow()
    expect(() => parseGVariant('[1, 2] trailing')).toThrow()
  })
})

describe('parseGnomeLocations', () => {
  it('reads the real Istanbul entry, preferring the city coordinates', () => {
    const [loc] = parseGnomeLocations(ISTANBUL_RAW)!
    expect(loc.name).toBe('Istanbul')
    expect(loc.lat).toBeCloseTo(41.0186, 3)
    expect(loc.lon).toBeCloseTo(28.9647, 3)
    expect(loc.variant).toBe(ISTANBUL_VARIANT)
    expect(loc.id).toBe('41.0186,28.9647')
  })

  it('uses the location coordinates when there is no parent city', () => {
    const raw =
      "[<(uint32 2, <('Somewhere', '', false, [(0.5, 0.25)], @a(dd) [])>)>, <(uint32 2, <('Istanbul', 'LTBA', true, [(0.715, 0.5029)], [(0.7159, 0.5055)])>)>]"
    const locs = parseGnomeLocations(raw)!
    expect(locs.map((l) => l.name)).toEqual(['Somewhere', 'Istanbul'])
    expect(locs[0].lat).toBeCloseTo(28.6479, 3)
    expect(locs[0].lon).toBeCloseTo(14.3239, 3)
  })

  it('returns an empty list for an empty array and skips unusable entries', () => {
    expect(parseGnomeLocations('@av []')).toEqual([])
    expect(
      parseGnomeLocations("[<(uint32 2, <('NoCoords', '', false, @a(dd) [], @a(dd) [])>)>]")
    ).toEqual([])
    expect(parseGnomeLocations("[<(uint32 1, <'other'>)>]")).toEqual([])
  })

  it('returns null for text that is not a GVariant array', () => {
    expect(parseGnomeLocations('No such schema “org.gnome.Weather”')).toBeNull()
  })
})

describe('serializing', () => {
  it('quotes strings safely', () => {
    expect(quoteGVariantString("O'Brien \\ x")).toBe("'O\\'Brien \\\\ x'")
  })

  it('keeps an existing GWeather variant unchanged', () => {
    const [loc] = parseGnomeLocations(ISTANBUL_RAW)!
    expect(serializeLocation(loc)).toBe(ISTANBUL_VARIANT)
    expect(serializeGnomeLocations([loc])).toBe(ISTANBUL_RAW)
  })

  it('builds a detached location from coordinates when there is no variant', () => {
    const loc: WeatherLocation = { id: 'x', name: "Ankara'", lat: 39.92, lon: 32.85 }
    const text = serializeLocation(loc)
    expect(text).toMatch(
      /^\(uint32 2, <\('Ankara\\'', '', false, \[\(0\.69\d+, 0\.57\d+\)\], @a\(dd\) \[\]\)>\)$/
    )
    const [back] = parseGnomeLocations(`[<${text}>]`)!
    expect(back.name).toBe("Ankara'")
    expect(back.lat).toBeCloseTo(39.92, 6)
    expect(back.lon).toBeCloseTo(32.85, 6)
  })

  it('writes an empty list as a typed empty array', () => {
    expect(serializeGnomeLocations([])).toBe('@av []')
  })
})
