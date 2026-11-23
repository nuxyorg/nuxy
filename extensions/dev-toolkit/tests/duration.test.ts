import { describe, it, expect } from 'vitest'
import { durationKind, parseDuration } from '../utils/kinds/duration.ts'
import { ids, value } from './helpers.ts'

describe('duration kind', () => {
  it.each([
    ['PT1H30M', 5_400_000],
    ['P1DT2H', 93_600_000],
    ['PT0.5S', 500],
    ['P2W', 1_209_600_000],
    ['90m', 5_400_000],
    ['5400s', 5_400_000],
    ['1h30m', 5_400_000],
    ['1h 30m 15s', 5_415_000],
    ['250ms', 250],
    ['1.5h', 5_400_000],
    ['2d', 172_800_000],
    ['1:30:00', 5_400_000],
    ['1:30', 90_000],
  ])('parses %s', (input, ms) => {
    expect(parseDuration(input)?.ms).toBe(ms)
  })

  it.each(['P', 'PT', '1x', 'h', '1:60', '10', '', 'P1Y', 'P1M'])('rejects %s', (input) => {
    expect(parseDuration(input)).toBeNull()
  })

  it('scores ISO 0.9, units 0.75, clock 0.7 (0.5 for m:ss)', () => {
    expect(durationKind.detect('PT1H30M')).toBe(0.9)
    expect(durationKind.detect('90m')).toBe(0.75)
    expect(durationKind.detect('1:30:00')).toBe(0.7)
    expect(durationKind.detect('1:30')).toBe(0.5)
    expect(durationKind.detect('hello')).toBe(0)
  })

  it('converts to the other forms and totals', async () => {
    expect(ids(durationKind, '90m')).toEqual(['iso', 'human', 'clock', 'seconds', 'ms', 'minutes'])
    expect(await value(durationKind, '90m', 'iso')).toBe('PT1H30M')
    expect(await value(durationKind, '90m', 'human')).toBe('1h 30m')
    expect(await value(durationKind, '90m', 'clock')).toBe('1:30:00')
    expect(await value(durationKind, '90m', 'seconds')).toBe('5400')
    expect(await value(durationKind, '90m', 'ms')).toBe('5400000')
    expect(await value(durationKind, '90m', 'minutes')).toBe('90')
    expect(await value(durationKind, 'P1DT2H0.5S', 'iso')).toBe('P1DT2H0.5S')
    expect(await value(durationKind, 'P1DT2H0.5S', 'human')).toBe('1d 2h 0.5s')
    expect(await value(durationKind, 'P1DT2H', 'clock')).toBe('26:00:00')
    expect(await value(durationKind, '250ms', 'iso')).toBe('PT0.25S')
    expect(await value(durationKind, '0s', 'iso')).toBe('PT0S')
  })
})
