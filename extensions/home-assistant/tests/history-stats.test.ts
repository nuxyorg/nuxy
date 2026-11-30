import { describe, it, expect } from 'vitest'
import { moveHistoryCursor, seriesStats } from '../utils/history-stats.ts'

describe('seriesStats', () => {
  it('computes min/max/avg over finite values', () => {
    expect(seriesStats([{ v: 10 }, { v: null }, { v: 20 }, { v: 30 }])).toEqual({
      min: 10,
      max: 30,
      avg: 20,
      count: 3,
    })
  })
})

describe('moveHistoryCursor', () => {
  it('clamps movement within the series', () => {
    expect(moveHistoryCursor(10, 0, -1)).toBe(0)
    expect(moveHistoryCursor(10, 5, 1)).toBe(6)
    expect(moveHistoryCursor(10, 9, 5)).toBe(9)
  })
})
