import type { DayBucket, TokenTotals } from '../types.ts'
import { emptyTotals } from './format.ts'

/** How many local calendar days the detail panel charts. */
export const HISTORY_DAYS = 7

/** Local calendar day key `YYYY-MM-DD`. */
export function dayKey(at: number): string {
  const d = new Date(at)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Local midnight of `at`. */
export function dayStart(at: number): number {
  const d = new Date(at)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

/** Oldest → newest empty buckets covering the last `days` local days including today. */
export function buildEmptyHistory(now: number, days = HISTORY_DAYS): DayBucket[] {
  const today = dayStart(now)
  const out: DayBucket[] = []
  for (let i = days - 1; i >= 0; i--) {
    const at = today - i * 86_400_000
    out.push({ day: dayKey(at), at, totals: emptyTotals(), requests: 0 })
  }
  return out
}

/** Epoch ms of the oldest history bucket’s midnight. */
export function historySince(now: number, days = HISTORY_DAYS): number {
  return dayStart(now) - (days - 1) * 86_400_000
}

export function addTotals(into: TokenTotals, delta: TokenTotals): void {
  into.input += delta.input
  into.output += delta.output
  into.cacheRead += delta.cacheRead
  into.cacheWrite += delta.cacheWrite
  if (delta.costUsd !== null) {
    into.costUsd = (into.costUsd ?? 0) + delta.costUsd
  }
}

/** Adds `delta` into the bucket whose local day contains `at`, if that day is in range. */
export function applyToHistory(
  history: DayBucket[],
  at: number,
  delta: TokenTotals,
  requests = 0
): void {
  const key = dayKey(at)
  const bucket = history.find((d) => d.day === key)
  if (!bucket) return
  addTotals(bucket.totals, delta)
  if (requests) bucket.requests = (bucket.requests ?? 0) + requests
}

export function tokenSum(t: TokenTotals): number {
  return t.input + t.output + t.cacheRead + t.cacheWrite
}

/** Sparkline values (total tokens per day), oldest → newest. */
export function historySeries(history: DayBucket[]): number[] {
  return history.map((d) => tokenSum(d.totals))
}

export function todayFromHistory(history: DayBucket[], now: number): TokenTotals {
  const key = dayKey(now)
  const bucket = history.find((d) => d.day === key)
  return bucket ? { ...bucket.totals } : emptyTotals()
}
