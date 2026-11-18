import type { WindowKind } from '../types.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

export function windowKind(minutes: number | null): WindowKind {
  if (minutes === 300) return 'session'
  if (minutes === 10_080) return 'weekly'
  if (minutes === 43_200) return 'monthly'
  return 'other'
}

/** "3d 5h", "2h 14m", "9m" or "<1m". */
export function formatDuration(ms: number): string {
  if (!(ms >= MINUTE)) return '<1m'
  if (ms >= DAY) return `${Math.floor(ms / DAY)}d ${Math.floor((ms % DAY) / HOUR)}h`
  if (ms >= HOUR) return `${Math.floor(ms / HOUR)}h ${Math.floor((ms % HOUR) / MINUTE)}m`
  return `${Math.floor(ms / MINUTE)}m`
}

/** 999, 1.3K, 13K, 3.4M, 2.1B. */
export function formatTokens(n: number): string {
  const units: [number, string][] = [
    [1e9, 'B'],
    [1e6, 'M'],
    [1e3, 'K'],
  ]
  for (const [size, suffix] of units) {
    if (n >= size) {
      const v = n / size
      return `${v >= 10 ? Math.round(v) : Number(v.toFixed(1))}${suffix}`
    }
  }
  return String(Math.round(n))
}

export function localDayStart(now: number): number {
  const d = new Date(now)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

/** `[yyyy, mm, dd]` of the local date, as Codex names its session folders. */
export function dayDirParts(now: number): [string, string, string] {
  const d = new Date(now)
  const pad = (n: number) => String(n).padStart(2, '0')
  return [String(d.getFullYear()), pad(d.getMonth() + 1), pad(d.getDate())]
}

export function clampPercent(v: unknown): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : 0
  return Math.min(100, Math.max(0, n))
}

export function emptyTotals(costUsd: number | null = null) {
  return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costUsd }
}

export function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0
}
