import type { TrackQuery } from '../types.ts'

const BASE = 'https://lrclib.net/api'
/** A synced result may differ from the player's length by this much (ms). */
const DURATION_TOLERANCE_MS = 4000

/** Drops "- Remastered 2011", "(feat. X)", "[Official Video]" and similar suffixes. */
export function cleanTitle(title: string): string {
  return title
    .replace(
      /\s*[([][^)\]]*\b(feat\.?|ft\.?|with|remaster(ed)?|live|version|edit|official|video|audio|lyrics?)\b[^)\]]*[)\]]/gi,
      ''
    )
    .replace(/\s+-\s+.*\b(remaster(ed)?|live|version|edit|mono|stereo)\b.*$/i, '')
    .trim()
}

/** Exact-match lookup (`/api/get`). */
export function lrclibGetUrl(q: TrackQuery): string {
  const params = new URLSearchParams({ track_name: q.title, artist_name: q.artist })
  if (q.album) params.set('album_name', q.album)
  if (q.durationMs !== undefined) params.set('duration', String(Math.round(q.durationMs / 1000)))
  return `${BASE}/get?${params}`
}

/** Fuzzy lookup (`/api/search`) with the cleaned title. */
export function lrclibSearchUrl(q: Pick<TrackQuery, 'title' | 'artist'>): string {
  const params = new URLSearchParams({ track_name: cleanTitle(q.title), artist_name: q.artist })
  return `${BASE}/search?${params}`
}

interface LrclibRecord {
  duration?: number
  syncedLyrics?: string | null
  plainLyrics?: string | null
}

function isRecord(x: unknown): x is LrclibRecord {
  return !!x && typeof x === 'object' && !Array.isArray(x)
}

const text = (s: unknown): string | null => (typeof s === 'string' && s.trim() ? s : null)

/**
 * Best lyrics from an LRCLIB answer (`/get` object or `/search` array): synced
 * lyrics with the closest length first, then plain lyrics.
 */
export function pickLrclibResult(
  data: unknown,
  durationMs: number | undefined
): { text: string; synced: boolean } | null {
  const records = (Array.isArray(data) ? data : [data]).filter(isRecord)
  const off = (r: LrclibRecord): number =>
    durationMs === undefined || typeof r.duration !== 'number'
      ? 0
      : Math.abs(r.duration * 1000 - durationMs)
  const synced = records
    .filter((r) => text(r.syncedLyrics) && off(r) <= DURATION_TOLERANCE_MS)
    .sort((a, b) => off(a) - off(b))[0]
  if (synced) return { text: synced.syncedLyrics!, synced: true }
  const plain = records.find((r) => text(r.plainLyrics))
  return plain ? { text: plain.plainLyrics!, synced: false } : null
}
