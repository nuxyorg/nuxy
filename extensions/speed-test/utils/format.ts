import type { Phase } from '../types.ts'

const num = (n: number, decimals: number, locale: string) =>
  n.toLocaleString(locale, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })

/** Mbps: one decimal under 100, whole numbers from there. */
export function formatMbps(n: number, locale: string): string {
  return num(n, n < 100 ? 1 : 0, locale)
}

/** Milliseconds: one decimal under 10. */
export function formatMs(n: number, locale: string): string {
  return num(n, n < 10 ? 1 : 0, locale)
}

const UNITS = ['B', 'kB', 'MB', 'GB', 'TB']

/** Decimal units (1 MB = 10⁶ bytes), as speeds are measured. */
export function formatBytes(bytes: number, locale: string): string {
  let n = bytes
  let i = 0
  while (n >= 1000 && i < UNITS.length - 1) {
    n /= 1000
    i++
  }
  return `${num(n, i > 0 && n < 10 ? 1 : 0, locale)} ${UNITS[i]}`
}

/** The part of the whole run (0…100) each phase covers, in order. */
const SPANS: Record<Phase, [number, number]> = {
  latency: [0, 10],
  download: [10, 55],
  upload: [55, 100],
}

/** Progress of the whole run, 0…100. */
export function overallProgress(phase: Phase, phaseProgress: number): number {
  const [from, to] = SPANS[phase]
  return from + (to - from) * Math.min(1, Math.max(0, phaseProgress))
}
