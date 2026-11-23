/**
 * Measurement and scoring helpers shared by the measuring tools (Speed Test, Network Doctor).
 * Pure functions, no host APIs: safe in a backend worker and in a frontend bundle.
 */

export type Grade = 'great' | 'good' | 'average' | 'poor'

/**
 * Where a metric scores 100 (`great`), 75 (`good`), 50 (`average`) and 0 (`zero`); linear in
 * between. `great > zero` means higher is better (speeds), else lower is (delays, loss).
 */
export interface Thresholds {
  great: number
  good: number
  average: number
  zero: number
}

export function median(xs: readonly number[]): number | null {
  if (xs.length === 0) return null
  const s = [...xs].sort((a, b) => a - b)
  const mid = s.length >> 1
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

/** Mean absolute change between consecutive samples (as most speed tests report it). */
export function jitter(xs: readonly number[]): number | null {
  if (xs.length < 2) return null
  let sum = 0
  for (let i = 1; i < xs.length; i++) sum += Math.abs(xs[i] - xs[i - 1])
  return sum / (xs.length - 1)
}

export function metricScore(value: number, t: Thresholds): number {
  const points: Array<[number, number]> = [
    [t.zero, 0],
    [t.average, 50],
    [t.good, 75],
    [t.great, 100],
  ]
  const up = t.great > t.zero
  // Progress along the scale, in the direction that is better.
  const better = (a: number, b: number) => (up ? a >= b : a <= b)
  if (better(value, t.great)) return 100
  if (!better(value, t.zero)) return 0
  for (let i = 1; i < points.length; i++) {
    const [v0, s0] = points[i - 1]
    const [v1, s1] = points[i]
    if (better(value, v0) && !better(value, v1)) {
      return s0 + ((value - v0) / (v1 - v0)) * (s1 - s0)
    }
  }
  return 100
}

export function gradeOf(score: number): Grade {
  if (score >= 85) return 'great'
  if (score >= 65) return 'good'
  if (score >= 45) return 'average'
  return 'poor'
}

/** Half the mean, half the worst score, rounded: one bad number (e.g. bufferbloat) shows. */
export function combineScores(scores: readonly number[]): number | null {
  if (scores.length === 0) return null
  const mean = scores.reduce((a, b) => a + b, 0) / scores.length
  return Math.round(0.5 * mean + 0.5 * Math.min(...scores))
}
