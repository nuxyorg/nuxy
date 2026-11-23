export type DurationUnit = 's' | 'min' | 'h' | 'd'

/** Rounds an uptime to one unit: 45 s, 12 min, 3 h, 4 d. */
export function durationParts(sec: number): { n: number; unit: DurationUnit } {
  const s = Math.max(0, Math.floor(sec))
  if (s < 60) return { n: s, unit: 's' }
  if (s < 3600) return { n: Math.floor(s / 60), unit: 'min' }
  if (s < 86400) return { n: Math.floor(s / 3600), unit: 'h' }
  return { n: Math.floor(s / 86400), unit: 'd' }
}

/** Localized uptime through the `duration.<unit>` keys (`{n} h`). */
export function formatDuration(
  sec: number,
  t: (key: string, vars?: Record<string, string | number>) => string
): string {
  const { n, unit } = durationParts(sec)
  return t(`duration.${unit}`, { n })
}

/** Resident memory: 150000 KiB → "146 MB". */
export function formatKb(kb: number): string {
  if (kb < 1024) return `${kb} KB`
  const mb = kb / 1024
  if (mb < 1024) return `${Math.round(mb)} MB`
  return `${(mb / 1024).toFixed(1)} GB`
}
