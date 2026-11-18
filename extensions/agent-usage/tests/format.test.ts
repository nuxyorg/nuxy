import { describe, it, expect } from 'vitest'
import {
  formatDuration,
  formatTokens,
  windowKind,
  localDayStart,
  dayDirParts,
} from '../utils/format.ts'

describe('windowKind', () => {
  it('names the usual window lengths', () => {
    expect(windowKind(300)).toBe('session')
    expect(windowKind(10080)).toBe('weekly')
    expect(windowKind(43200)).toBe('monthly')
    expect(windowKind(60)).toBe('other')
    expect(windowKind(null)).toBe('other')
  })
})

describe('formatDuration', () => {
  it('shows days and hours, hours and minutes, or minutes', () => {
    expect(formatDuration(3 * 86_400_000 + 5 * 3_600_000 + 60_000)).toBe('3d 5h')
    expect(formatDuration(2 * 3_600_000 + 14 * 60_000)).toBe('2h 14m')
    expect(formatDuration(9 * 60_000 + 30_000)).toBe('9m')
    expect(formatDuration(10_000)).toBe('<1m')
    expect(formatDuration(-5)).toBe('<1m')
  })
})

describe('formatTokens', () => {
  it('abbreviates large counts', () => {
    expect(formatTokens(0)).toBe('0')
    expect(formatTokens(999)).toBe('999')
    expect(formatTokens(1_250)).toBe('1.3K')
    expect(formatTokens(12_500)).toBe('13K')
    expect(formatTokens(3_400_000)).toBe('3.4M')
    expect(formatTokens(2_100_000_000)).toBe('2.1B')
  })
})

describe('local day helpers', () => {
  it('localDayStart is local midnight', () => {
    const t = new Date(2026, 10, 18, 15, 30).getTime()
    expect(localDayStart(t)).toBe(new Date(2026, 10, 18).getTime())
  })

  it('dayDirParts gives zero-padded year, month and day', () => {
    expect(dayDirParts(new Date(2026, 0, 5).getTime())).toEqual(['2026', '01', '05'])
  })
})
