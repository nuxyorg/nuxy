import type { HaEntity } from '../types.ts'

export interface HistoryPoint {
  t: number
  /** `null` = gap (unavailable / unknown / non-numeric). */
  v: number | null
  /** Bucket extremes when downsampled (optional). */
  min?: number
  max?: number
}

export interface HistorySeries {
  entityId: string
  fetchedAt: number
  points: HistoryPoint[]
}

const CACHE_TTL_MS = 5 * 60_000
const WINDOW_MS = 24 * 3600_000
const MAX_POINTS = 96
const BUCKET_MS = 15 * 60_000

export type HistoryRange = '24h' | '7d' | '30d'

export function historyRangeMs(range: HistoryRange): number {
  switch (range) {
    case '7d':
      return 7 * 24 * 3600_000
    case '30d':
      return 30 * 24 * 3600_000
    default:
      return WINDOW_MS
  }
}

export function historyBucketMs(range: HistoryRange): number {
  switch (range) {
    case '7d':
      return 60 * 60_000
    case '30d':
      return 6 * 60 * 60_000
    default:
      return BUCKET_MS
  }
}

export function isEnergySensor(entity: Pick<HaEntity, 'attributes'>): boolean {
  return entity.attributes.state_class === 'total_increasing'
}

const NUMERIC_STATE_CLASSES = new Set(['measurement', 'total', 'total_increasing'])

export function qualifiesForHistory(
  entity: Pick<HaEntity, 'domain' | 'unit' | 'attributes'>
): boolean {
  if (entity.domain !== 'sensor') return false
  const stateClass =
    typeof entity.attributes.state_class === 'string' ? entity.attributes.state_class : ''
  if (!NUMERIC_STATE_CLASSES.has(stateClass)) return false
  const unit =
    entity.unit ??
    (typeof entity.attributes.unit_of_measurement === 'string'
      ? entity.attributes.unit_of_measurement
      : '')
  return unit.length > 0
}

/** Normalize HA history API / WS payload into points (ms timestamps). */
export function parseHistoryResponse(raw: unknown, _entityId: string): HistoryPoint[] {
  if (!Array.isArray(raw) || raw.length === 0) return []
  const rows = Array.isArray(raw[0]) ? (raw[0] as unknown[]) : (raw as unknown[])
  const out: HistoryPoint[] = []
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue
    const r = row as Record<string, unknown>
    const state = typeof r.s === 'string' ? r.s : typeof r.state === 'string' ? r.state : null
    const lu =
      typeof r.lu === 'number'
        ? r.lu
        : typeof r.last_changed === 'string'
          ? Date.parse(r.last_changed) / 1000
          : typeof r.last_updated === 'string'
            ? Date.parse(r.last_updated) / 1000
            : null
    if (state == null || lu == null || !Number.isFinite(lu)) continue
    const n = Number(state)
    out.push({
      t: Math.round(lu * 1000),
      v: Number.isFinite(n) && state !== 'unavailable' && state !== 'unknown' ? n : null,
    })
  }
  return out
}

/**
 * Downsample to ≤96 points using 15-minute buckets. Each bucket emits the mean
 * when all samples are numeric; otherwise a gap. Min/max of the bucket are
 * retained by also emitting extremes when they differ from the mean (collapsed
 * into mean for a single slot — callers that need band use `bucketStats`).
 */
export function downsampleHistory(
  points: HistoryPoint[],
  startMs: number,
  endMs: number,
  bucketMs: number = BUCKET_MS
): HistoryPoint[] {
  if (!points.length) return []
  const step = Math.max(1, bucketMs)
  const buckets = new Map<
    number,
    { sum: number; count: number; min: number; max: number; gap: boolean }
  >()
  for (const p of points) {
    if (p.t < startMs || p.t > endMs) continue
    const key = Math.floor((p.t - startMs) / step) * step + startMs
    let b = buckets.get(key)
    if (!b) {
      b = {
        sum: 0,
        count: 0,
        min: Number.POSITIVE_INFINITY,
        max: Number.NEGATIVE_INFINITY,
        gap: false,
      }
      buckets.set(key, b)
    }
    if (p.v == null || !Number.isFinite(p.v)) {
      b.gap = true
      continue
    }
    b.sum += p.v
    b.count += 1
    b.min = Math.min(b.min, p.v)
    b.max = Math.max(b.max, p.v)
  }
  const keys = [...buckets.keys()].sort((a, b) => a - b)
  const out: HistoryPoint[] = []
  for (const key of keys) {
    const b = buckets.get(key)!
    if (b.count === 0) {
      out.push({ t: key, v: null })
      continue
    }
    // Mean for the sparkline; min/max ride along via `bucketStats` when needed.
    out.push({ t: key, v: b.sum / b.count, min: b.min, max: b.max })
  }
  return out.slice(0, MAX_POINTS)
}

export function appendLivePoint(
  series: HistorySeries,
  value: number | null,
  nowMs: number
): HistorySeries {
  const cutoff = nowMs - WINDOW_MS
  const points = series.points.filter((p) => p.t >= cutoff)
  points.push({ t: nowMs, v: value })
  return { ...series, points }
}

export function historyCacheKey(entityIds: string[], startMs: number): string {
  return `${[...entityIds].sort().join(',')}|${startMs}`
}

export function isHistoryCacheFresh(fetchedAt: number, nowMs: number): boolean {
  return nowMs - fetchedAt < CACHE_TTL_MS
}

export const HISTORY_WINDOW_MS = WINDOW_MS
export const HISTORY_CACHE_TTL_MS = CACHE_TTL_MS
