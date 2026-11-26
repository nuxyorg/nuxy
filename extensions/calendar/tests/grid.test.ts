/* cspell:disable -- Turkish/English date vocabulary and fixtures. */
import { describe, it, expect } from 'vitest'
import {
  addMonths,
  buildGrid,
  dayKey,
  getDaysInMonth,
  gridCellDate,
  shiftDays,
  startOfDay,
  weekdayLabels,
} from '../utils/grid.ts'

describe('getDaysInMonth', () => {
  it('handles 31/30-day months and leap years', () => {
    expect(getDaysInMonth(2025, 0)).toBe(31)
    expect(getDaysInMonth(2025, 3)).toBe(30)
    expect(getDaysInMonth(2025, 1)).toBe(28)
    expect(getDaysInMonth(2024, 1)).toBe(29)
  })
})

describe('buildGrid', () => {
  it('always returns 42 cells', () => {
    for (let month = 0; month < 12; month++) expect(buildGrid(2025, month).length).toBe(42)
  })

  it('current-month cells span the month in order', () => {
    const current = buildGrid(2025, 0).filter((c) => c.monthOffset === 0)
    expect(current.map((c) => c.day)).toEqual(Array.from({ length: 31 }, (_, i) => i + 1))
  })

  it('pads with previous-month days (Monday-first)', () => {
    // 2025-01-01 is a Wednesday → 2 leading cells (Dec 30, 31)
    const leading = buildGrid(2025, 0, 1).filter((c) => c.monthOffset === -1)
    expect(leading.map((c) => c.day)).toEqual([30, 31])
  })

  it('pads with next-month days starting at 1', () => {
    const trailing = buildGrid(2025, 0, 1).filter((c) => c.monthOffset === 1)
    expect(trailing[0].day).toBe(1)
  })

  it('has no leading cells when the month starts on weekStart', () => {
    expect(buildGrid(2024, 3, 1).filter((c) => c.monthOffset === -1)).toHaveLength(0)
  })

  it('respects a Sunday-first week', () => {
    expect(buildGrid(2025, 0, 0).filter((c) => c.monthOffset === -1)).toHaveLength(3)
  })

  it('gridCellDate resolves overflow cells to real dates', () => {
    const grid = buildGrid(2025, 0, 1)
    expect(dayKey(gridCellDate(2025, 0, grid[0]))).toBe('2024-12-30')
    expect(dayKey(gridCellDate(2025, 0, grid[41]))).toBe('2025-02-09')
  })
})

describe('shiftDays', () => {
  it('moves across month and year boundaries', () => {
    expect(dayKey(shiftDays(new Date(2025, 0, 31), 1))).toBe('2025-02-01')
    expect(dayKey(shiftDays(new Date(2025, 1, 1), -1))).toBe('2025-01-31')
    expect(dayKey(shiftDays(new Date(2025, 11, 31), 1))).toBe('2026-01-01')
    expect(dayKey(shiftDays(new Date(2025, 0, 25), 7))).toBe('2025-02-01')
  })

  it('returns local midnight', () => {
    const d = shiftDays(new Date(2025, 2, 3, 15, 30), 0)
    expect([d.getHours(), d.getMinutes()]).toEqual([0, 0])
  })
})

describe('addMonths', () => {
  it('clamps the day to the target month', () => {
    expect(dayKey(addMonths(new Date(2025, 0, 31), 1))).toBe('2025-02-28')
    expect(dayKey(addMonths(new Date(2025, 2, 15), -3))).toBe('2024-12-15')
  })
})

describe('startOfDay / dayKey', () => {
  it('formats local dates', () => {
    expect(dayKey(startOfDay(new Date(2026, 10, 9, 23, 59)))).toBe('2026-11-09')
  })
})

describe('weekdayLabels', () => {
  it('starts on the configured weekday', () => {
    expect(weekdayLabels(1, 'en')[0]).toMatch(/^Mon/)
    expect(weekdayLabels(1, 'en')[6]).toMatch(/^Sun/)
    expect(weekdayLabels(0, 'en')[0]).toMatch(/^Sun/)
    expect(weekdayLabels(1, 'tr')[0]).toMatch(/^Pzt/)
  })
})

describe('buildGrid (compact)', () => {
  it('drops trailing weeks that hold only next-month days', () => {
    // December 2026 (Monday-first) starts on Tuesday and ends on Thursday → 5 weeks.
    const cells = buildGrid(2026, 11, 1, true)
    expect(cells.length).toBe(35)
    expect(cells.at(-1)).toEqual({ day: 3, monthOffset: 1 })
  })

  it('keeps four weeks for a February that fills its rows exactly', () => {
    // February 2021 starts on a Monday and has 28 days.
    expect(buildGrid(2021, 1, 1, true).length).toBe(28)
  })

  it('keeps six weeks when the month needs them', () => {
    // August 2026 (Monday-first) starts on Saturday → 6 weeks.
    expect(buildGrid(2026, 7, 1, true).length).toBe(42)
  })
})
