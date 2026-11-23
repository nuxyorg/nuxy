import type { SpeedResult } from '../types.ts'

export type Grade = 'great' | 'good' | 'average' | 'poor'
export type UseCase = 'streaming' | 'gaming' | 'calls'

/**
 * Where a metric scores 100 (`great`), 75 (`good`), 50 (`average`) and 0 (`zero`); linear in
 * between. `great > zero` means higher is better (speeds), else lower is (delays).
 */
export interface Thresholds {
  great: number
  good: number
  average: number
  zero: number
}

export interface UseCaseScore {
  id: UseCase
  score: number
  grade: Grade
}

export interface QualityScore {
  /** 0…100 */
  overall: number
  grade: Grade
  useCases: UseCaseScore[]
}

const higher = (great: number, good: number, average: number): Thresholds => ({
  great,
  good,
  average,
  zero: 0,
})
const lower = (great: number, good: number, average: number, zero: number): Thresholds => ({
  great,
  good,
  average,
  zero,
})

/** Mbps / ms each use needs; see docs/changelog for the reasoning. */
const T = {
  streaming: {
    download: higher(50, 25, 10), // 4K needs ~25 Mbps, HD ~5–10
    loaded: lower(50, 150, 300, 1000),
  },
  gaming: {
    ping: lower(15, 35, 70, 200),
    jitter: lower(3, 8, 20, 60),
    loaded: lower(40, 100, 250, 800),
    download: higher(25, 10, 3),
  },
  calls: {
    download: higher(10, 4, 1.5),
    upload: higher(10, 4, 1.5),
    ping: lower(30, 70, 150, 400),
    jitter: lower(5, 15, 30, 80),
    loaded: lower(60, 150, 300, 1000),
  },
} as const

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

/** Half the mean, half the worst metric: one bad number (e.g. bufferbloat) shows. */
function combine(scores: number[]): number {
  const mean = scores.reduce((a, b) => a + b, 0) / scores.length
  return Math.round(0.5 * mean + 0.5 * Math.min(...scores))
}

/** How well the connection suits streaming, gaming and video calls; null when incomplete. */
export function scoreResult(r: SpeedResult): QualityScore | null {
  const { downloadMbps: down, uploadMbps: up, pingMs: ping } = r
  if (down === null || up === null || ping === null) return null
  const jitter = r.jitterMs ?? 0
  const worstLoaded =
    r.loadedDownMs === null && r.loadedUpMs === null
      ? null
      : Math.max(r.loadedDownMs ?? 0, r.loadedUpMs ?? 0)
  const opt = (v: number | null, t: Thresholds) => (v === null ? [] : [metricScore(v, t)])

  const parts: Record<UseCase, number[]> = {
    streaming: [
      metricScore(down, T.streaming.download),
      ...opt(r.loadedDownMs, T.streaming.loaded),
    ],
    gaming: [
      metricScore(ping, T.gaming.ping),
      metricScore(jitter, T.gaming.jitter),
      metricScore(down, T.gaming.download),
      ...opt(worstLoaded, T.gaming.loaded),
    ],
    calls: [
      metricScore(down, T.calls.download),
      metricScore(up, T.calls.upload),
      metricScore(ping, T.calls.ping),
      metricScore(jitter, T.calls.jitter),
      ...opt(r.loadedUpMs, T.calls.loaded),
    ],
  }
  const useCases = (Object.keys(parts) as UseCase[]).map((id) => {
    const score = combine(parts[id])
    return { id, score, grade: gradeOf(score) }
  })
  const overall = Math.round(useCases.reduce((a, u) => a + u.score, 0) / useCases.length)
  return { overall, grade: gradeOf(overall), useCases }
}
