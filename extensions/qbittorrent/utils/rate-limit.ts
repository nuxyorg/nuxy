import { formatSpeed } from './format.ts'

const K = 1024
const M = 1024 * K

/** Speed-limit presets in bytes/s; `0` = unlimited (qBittorrent's convention). */
export const RATE_PRESETS: readonly number[] = [
  0,
  100 * K,
  250 * K,
  500 * K,
  1 * M,
  2 * M,
  5 * M,
  10 * M,
]

// cspell:disable-next-line
const UNLIMITED_WORDS = new Set(['∞', 'inf', 'unlimited', 'none', '-', 'sınırsız', '無制限'])

const UNIT_FACTORS: Record<string, number> = { k: K, m: M, g: 1024 * M }

/**
 * Reads a typed speed limit into bytes/s. A bare number is KB/s (`500` → 500 KB/s);
 * `k` / `m` / `g` (optionally followed by `B`, `iB`, `/s`, `ps`) scale it, and a lone
 * `B` means bytes. `0` and words like "unlimited" give `0`. Anything else → `null`.
 */
export function parseRateLimit(input: string): number | null {
  const text = input.trim().toLocaleLowerCase()
  if (!text) return null
  if (UNLIMITED_WORDS.has(text)) return 0

  const match = /^(\d+(?:[.,]\d+)?)\s*([kmg])?(i?b)?(?:\/s|ps)?$/.exec(text)
  if (!match) return null
  const value = Number(match[1].replace(',', '.'))
  if (!Number.isFinite(value)) return null

  const [, , unit, bytes] = match
  const factor = unit ? UNIT_FACTORS[unit] : bytes ? 1 : K
  return Math.round(value * factor)
}

/** qBittorrent reports "no limit" as `0` or `-1`: both become `0`. */
export function normalizeRateLimit(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0
}

export function formatRateLimit(bps: number, unlimitedLabel: string): string {
  return bps > 0 ? formatSpeed(bps) : unlimitedLabel
}

/** Next (`delta > 0`) or previous preset from `current`; custom values snap in that direction. */
export function stepRatePreset(current: number, delta: number): number {
  if (delta > 0) return RATE_PRESETS.find((p) => p > current) ?? current
  if (delta < 0) {
    for (let i = RATE_PRESETS.length - 1; i >= 0; i -= 1) {
      if (RATE_PRESETS[i] < current) return RATE_PRESETS[i]
    }
  }
  return current
}

/** Index of the preset nearest to `value` (for the preset list's starting focus). */
export function nearestPresetIndex(value: number): number {
  let best = 0
  for (let i = 1; i < RATE_PRESETS.length; i += 1) {
    if (Math.abs(RATE_PRESETS[i] - value) < Math.abs(RATE_PRESETS[best] - value)) best = i
  }
  return best
}
