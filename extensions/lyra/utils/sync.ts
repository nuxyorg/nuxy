import type { NowPlaying } from '@nuxyorg/core'
import type { LyricLine } from '../types.ts'

/** Index of the last line whose start has passed, or -1 before the first line. */
export function lineIndexAt(lines: LyricLine[], t: number): number {
  let lo = 0
  let hi = lines.length - 1
  let found = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (lines[mid]!.start <= t) {
      found = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return found
}

/** Track position at `now` (ms), extrapolated while playing; null when the player gives none. */
export function positionAt(
  np: Pick<NowPlaying, 'playing' | 'positionMs' | 'capturedAt' | 'durationMs'>,
  now: number
): number | null {
  if (np.positionMs === undefined) return null
  const at = np.capturedAt ?? now
  const pos = np.playing ? np.positionMs + Math.max(0, now - at) : np.positionMs
  return np.durationMs !== undefined ? Math.min(pos, np.durationMs) : pos
}

/** Identity of the playing track; null when there is nothing to look lyrics up for. */
export function trackKey(np: NowPlaying): string | null {
  if (!np.title && !np.trackId) return null
  return [np.source ?? '', np.trackId ?? '', np.title ?? '', np.artist ?? ''].join('|')
}
