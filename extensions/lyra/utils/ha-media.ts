import type { NowPlaying } from '@nuxyorg/core'

export interface HaMediaPlayer {
  entityId: string
  name: string
  state: string
  title?: string | null
  artist?: string | null
  album?: string | null
  duration?: number | null
  position?: number | null
  positionUpdatedAt?: string | null
  volume?: number | null
}

/** Map a Home Assistant media_player snapshot into Lyra's NowPlaying shape. */
export function haPlayerToNowPlaying(p: HaMediaPlayer, nowMs = Date.now()): NowPlaying {
  const playing = p.state === 'playing'
  let positionMs: number | undefined
  let capturedAt: number | undefined
  if (typeof p.position === 'number' && Number.isFinite(p.position)) {
    positionMs = Math.round(p.position * 1000)
    capturedAt =
      typeof p.positionUpdatedAt === 'string' && p.positionUpdatedAt
        ? Date.parse(p.positionUpdatedAt) || nowMs
        : nowMs
  }
  return {
    source: `ha:${p.entityId}`,
    // Prefer friendly HA name when no track title yet (picker / empty state).
    title: typeof p.title === 'string' ? p.title : p.name || undefined,
    artist: typeof p.artist === 'string' ? p.artist : undefined,
    album: typeof p.album === 'string' ? p.album : undefined,
    playing,
    durationMs:
      typeof p.duration === 'number' && Number.isFinite(p.duration)
        ? Math.round(p.duration * 1000)
        : undefined,
    positionMs,
    capturedAt,
  }
}

export function isHaSource(source: string | undefined): boolean {
  return !!source?.startsWith('ha:')
}

export function haEntityIdFromSource(source: string): string | null {
  if (!source.startsWith('ha:')) return null
  return source.slice(3) || null
}

export function interpolatePosition(track: NowPlaying, nowMs: number): number | undefined {
  if (track.positionMs == null || track.capturedAt == null) return track.positionMs
  if (!track.playing) return track.positionMs
  const advanced = track.positionMs + (nowMs - track.capturedAt)
  if (track.durationMs != null) return Math.min(track.durationMs, Math.max(0, advanced))
  return Math.max(0, advanced)
}
