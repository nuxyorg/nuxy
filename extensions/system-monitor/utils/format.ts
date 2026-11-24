const UNITS = ['B', 'KB', 'MB', 'GB', 'TB']

/** Bytes in binary units with one decimal from MB up: `512 KB`, `1.4 GB`. */
export function formatBytes(bytes: number): string {
  let v = Math.max(0, bytes)
  let i = 0
  while (v >= 1024 && i < UNITS.length - 1) {
    v /= 1024
    i++
  }
  const digits = i >= 2 && v < 100 ? 1 : 0
  return `${v.toFixed(digits)} ${UNITS[i]}`
}

/** Bytes per second: `3.2 MB/s`. */
export function formatRate(bps: number): string {
  return `${formatBytes(bps)}/s`
}

/** GiB with one decimal, without the unit (for "6.1/16 GB"). */
export function gib(bytes: number): string {
  return (bytes / 1024 ** 3).toFixed(1)
}

/** Percent with no decimal from 10 up: `4.5 %`, `62 %`. */
export function formatPct(pct: number): string {
  return `${pct < 10 ? pct.toFixed(1) : Math.round(pct)} %`
}

export function formatTemp(celsius: number, unit: 'c' | 'f'): string {
  return unit === 'f' ? `${Math.round((celsius * 9) / 5 + 32)} °F` : `${Math.round(celsius)} °C`
}

/** Minutes as `2 h 05 min` / `45 min`. */
export function formatMinutes(minutes: number): string {
  const m = Math.max(0, Math.round(minutes))
  if (m < 60) return `${m} min`
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`
}
