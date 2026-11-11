/* cspell:disable -- city names, station codes and Turkish fixtures. */
import { describe, it, expect } from 'vitest'
import { parseGVariant, parseWorldClocks, serializeWorldClocks } from '../utils/gvariant.ts'

// Captured from `gsettings get org.gnome.clocks world-clocks` on the dev machine.
const TOKYO =
  "[{'location': <(uint32 2, <('Tokyo', 'RJTI', true, [(0.62191898430954862, 2.4408429589140699)], [(0.62282074357417661, 2.4391218722853854)])>)>}]"

describe('GVariant text format', () => {
  it('parses generic values', () => {
    expect(parseGVariant('[1, 2.5, -3e-2]')).toEqual([1, 2.5, -0.03])
    expect(parseGVariant("('a', true, uint32 7)")).toEqual({ tuple: ['a', true, 7] })
    expect(parseGVariant("<'x'>")).toEqual({ variant: 'x' })
    expect(parseGVariant("{'k': <1>}")).toEqual({ dict: [['k', { variant: 1 }]] })
    expect(parseGVariant('@aa{sv} []')).toEqual([])
    expect(parseGVariant(`'it\\'s' `)).toBe("it's")
    expect(parseGVariant(`"say \\"hi\\""`)).toBe('say "hi"')
  })

  it('reads the GNOME Clocks world-clocks key', () => {
    expect(parseWorldClocks(TOKYO)).toEqual([
      {
        name: 'Tokyo',
        code: 'RJTI',
        isCity: true,
        coords: [0.6219189843095486, 2.44084295891407],
        parentCoords: [0.6228207435741766, 2.4391218722853854],
      },
    ])
  })

  it('tolerates empty and malformed values', () => {
    expect(parseWorldClocks('@aa{sv} []')).toEqual([])
    expect(parseWorldClocks('')).toEqual([])
    expect(parseWorldClocks('[{}]')).toEqual([])
    expect(parseWorldClocks("[{'location': <(uint32 2, <('X', 'Y')>)>}]")).toEqual([])
  })

  it('serializes back to an equivalent value (round trip)', () => {
    const entries = parseWorldClocks(TOKYO)
    const text = serializeWorldClocks(entries)
    expect(text).toBe(
      "[{'location': <(uint32 2, <('Tokyo', 'RJTI', true, [(0.6219189843095486, 2.44084295891407)], [(0.6228207435741766, 2.4391218722853854)])>)>}]"
    )
    expect(parseWorldClocks(text)).toEqual(entries)
  })

  it('serializes empty lists, missing coords and quotes', () => {
    expect(serializeWorldClocks([])).toBe('@aa{sv} []')
    const text = serializeWorldClocks([
      { name: "St. John's", code: 'CYYT', isCity: true, coords: [1, 0], parentCoords: null },
    ])
    expect(text).toBe(
      "[{'location': <(uint32 2, <('St. John\\'s', 'CYYT', true, [(1.0, 0.0)], @a(dd) [])>)>}]"
    )
    expect(parseWorldClocks(text)[0].name).toBe("St. John's")
  })
})
