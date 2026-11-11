/* cspell:disable -- city names, station codes and Turkish fixtures. */
import { describe, it, expect } from 'vitest'
import {
  wallClock,
  offsetMinutes,
  wallToUtc,
  nextDstChange,
  calendarDayDiff,
  formatUtcOffset,
  isValidTimeZone,
  isDaytime,
} from '../utils/tz.ts'

describe('tz utils', () => {
  it('reads the wall clock of a zone', () => {
    const w = wallClock(Date.UTC(2026, 10, 10, 12, 32, 5), 'Asia/Tokyo')
    expect(w).toMatchObject({ year: 2026, month: 11, day: 10, hour: 21, minute: 32, second: 5 })
    expect(w.weekday).toBe(2) // Tuesday
  })

  it('computes UTC offsets including DST', () => {
    expect(offsetMinutes(Date.UTC(2026, 0, 15), 'Europe/Istanbul')).toBe(180)
    expect(offsetMinutes(Date.UTC(2026, 0, 15), 'America/New_York')).toBe(-300)
    expect(offsetMinutes(Date.UTC(2026, 6, 15), 'America/New_York')).toBe(-240)
    expect(offsetMinutes(Date.UTC(2026, 0, 15), 'Asia/Kolkata')).toBe(330)
  })

  it('converts a wall clock to an instant in any zone', () => {
    const at = wallToUtc({ year: 2026, month: 3, day: 9, hour: 8, minute: 0 }, 'America/New_York')
    expect(at.toISOString()).toBe('2026-03-09T12:00:00.000Z')
    const before = wallToUtc(
      { year: 2026, month: 3, day: 7, hour: 8, minute: 0 },
      'America/New_York'
    )
    expect(before.toISOString()).toBe('2026-03-07T13:00:00.000Z')
  })

  it('finds the next DST change', () => {
    const next = nextDstChange('America/New_York', new Date(Date.UTC(2026, 0, 1)))
    expect(next?.at.toISOString()).toBe('2026-03-08T07:00:00.000Z')
    expect(next).toMatchObject({ before: -300, after: -240 })
    const autumn = nextDstChange('America/New_York', new Date(Date.UTC(2026, 5, 1)))
    expect(autumn?.at.toISOString()).toBe('2026-11-01T06:00:00.000Z')
    expect(nextDstChange('Europe/Istanbul', new Date(Date.UTC(2026, 0, 1)))).toBeNull()
  })

  it('compares calendar days between zones', () => {
    const at = Date.UTC(2026, 10, 10, 20, 0) // 23:00 Istanbul, 05:00+1 Tokyo, 15:00 NY
    expect(calendarDayDiff(at, 'Asia/Tokyo', 'Europe/Istanbul')).toBe(1)
    expect(calendarDayDiff(at, 'America/New_York', 'Europe/Istanbul')).toBe(0)
    expect(calendarDayDiff(Date.UTC(2026, 10, 10, 2), 'America/New_York', 'Asia/Tokyo')).toBe(-1)
  })

  it('formats UTC offsets', () => {
    expect(formatUtcOffset(540)).toBe('UTC+09:00')
    expect(formatUtcOffset(-210)).toBe('UTC-03:30')
    expect(formatUtcOffset(0)).toBe('UTC+00:00')
  })

  it('validates zones and day/night', () => {
    expect(isValidTimeZone('Asia/Tokyo')).toBe(true)
    expect(isValidTimeZone('Mars/Olympus')).toBe(false)
    expect(isDaytime(Date.UTC(2026, 10, 10, 3), 'Asia/Tokyo')).toBe(true) // 12:00
    expect(isDaytime(Date.UTC(2026, 10, 10, 15), 'Asia/Tokyo')).toBe(false) // 00:00
  })
})
