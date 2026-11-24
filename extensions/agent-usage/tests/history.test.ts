import { describe, it, expect } from 'vitest'
import {
  HISTORY_DAYS,
  applyToHistory,
  buildEmptyHistory,
  dayKey,
  historySeries,
  historySince,
  todayFromHistory,
  tokenSum,
} from '../utils/history.ts'
import { emptyTotals } from '../utils/format.ts'

const NOW = new Date(2026, 10, 24, 15, 30).getTime() // Nov 24 2026 local

describe('buildEmptyHistory', () => {
  it('returns HISTORY_DAYS buckets ending today', () => {
    const h = buildEmptyHistory(NOW)
    expect(h).toHaveLength(HISTORY_DAYS)
    expect(h[h.length - 1].day).toBe(dayKey(NOW))
    expect(h[0].at).toBe(historySince(NOW))
    expect(h.every((d) => tokenSum(d.totals) === 0)).toBe(true)
  })
})

describe('applyToHistory', () => {
  it('adds into the matching local day and ignores out-of-range times', () => {
    const h = buildEmptyHistory(NOW)
    applyToHistory(h, NOW, { ...emptyTotals(), input: 10, output: 2 }, 1)
    applyToHistory(h, NOW - 86_400_000, { ...emptyTotals(), input: 5 }, 2)
    applyToHistory(h, NOW - 30 * 86_400_000, { ...emptyTotals(), input: 999 }, 1)
    expect(todayFromHistory(h, NOW)).toEqual({
      input: 10,
      output: 2,
      cacheRead: 0,
      cacheWrite: 0,
      costUsd: null,
    })
    expect(h[h.length - 2].totals.input).toBe(5)
    expect(h[h.length - 2].requests).toBe(2)
    expect(historySeries(h).reduce((a, b) => a + b, 0)).toBe(17)
  })
})
