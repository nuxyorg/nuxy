const UNITS = ['B', 'kB', 'MB', 'GB', 'TB', 'PB']

/** Decimal units, as file managers and `df -H` show them: `1.2 GB`, `640 MB`. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—'
  let n = bytes
  let u = 0
  while (n >= 1000 && u < UNITS.length - 1) {
    n /= 1000
    u++
  }
  const digits = u === 0 || n >= 100 ? 0 : n >= 10 ? 1 : 2
  return `${String(Number(n.toFixed(digits)))} ${UNITS[u]}`
}

/** How full a filesystem is: used of its whole size (the fill bar). */
export function usedShare(p: { size: number; used: number }): number {
  return p.size > 0 ? p.used / p.size : 0
}

export type AgeUnit = 's' | 'min' | 'h' | 'd' | 'mo' | 'y'

/** How long ago, in the largest whole unit. */
export function ageParts(ms: number, now: number): { n: number; unit: AgeUnit } {
  const s = Math.max(0, Math.round((now - ms) / 1000))
  if (s < 60) return { n: s, unit: 's' }
  const min = Math.floor(s / 60)
  if (min < 60) return { n: min, unit: 'min' }
  const h = Math.floor(min / 60)
  if (h < 24) return { n: h, unit: 'h' }
  const d = Math.floor(h / 24)
  if (d < 60) return { n: d, unit: 'd' }
  if (d < 730) return { n: Math.floor(d / 30), unit: 'mo' }
  return { n: Math.floor(d / 365), unit: 'y' }
}
