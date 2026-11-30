import type { HistoryPoint } from './history.ts'

export interface SeriesStats {
  min: number | null
  max: number | null
  avg: number | null
  count: number
}

export function seriesStats(points: Array<{ v: number | null }>): SeriesStats {
  const nums = points.map((p) => p.v).filter((v): v is number => v != null && Number.isFinite(v))
  if (!nums.length) return { min: null, max: null, avg: null, count: 0 }
  const min = Math.min(...nums)
  const max = Math.max(...nums)
  const avg = nums.reduce((a, b) => a + b, 0) / nums.length
  return { min, max, avg, count: nums.length }
}

/** Move cursor by `delta` buckets; clamps to [0, length-1]. */
export function moveHistoryCursor(length: number, index: number, delta: number): number {
  if (length <= 0) return 0
  return Math.max(0, Math.min(length - 1, index + delta))
}

export type { HistoryPoint }
