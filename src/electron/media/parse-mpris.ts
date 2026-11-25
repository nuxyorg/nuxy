import type { MediaCommand } from '@nuxyorg/core'
import type { NowPlaying } from './types.js'

const MPRIS_PREFIX = 'org.mpris.MediaPlayer2.'

/** Bus name → short source id (`org.mpris.MediaPlayer2.spotify` → `spotify`). */
export function mprisBusNameToSource(busName: string): string {
  if (!busName.startsWith(MPRIS_PREFIX)) return busName
  return busName.slice(MPRIS_PREFIX.length)
}

function unwrapVariant(value: unknown): unknown {
  if (
    value !== null &&
    typeof value === 'object' &&
    'value' in value &&
    typeof (value as { value: unknown }).value !== 'undefined'
  ) {
    return (value as { value: unknown }).value
  }
  return value
}

function stringFromMetadataField(value: unknown): string | undefined {
  const v = unwrapVariant(value)
  if (typeof v === 'string' && v.trim() !== '') return v.trim()
  if (Array.isArray(v)) {
    const first = v.map(unwrapVariant).find((x) => typeof x === 'string' && x.trim())
    if (typeof first === 'string') return first.trim()
  }
  return undefined
}

/** MPRIS times are microseconds (int64 → bigint from dbus-next); returns ms or undefined. */
function microsToMs(value: unknown): number | undefined {
  const v = unwrapVariant(value)
  const n = typeof v === 'bigint' ? Number(v) : v
  if (typeof n !== 'number' || !isFinite(n) || n < 0) return undefined
  return Math.round(n / 1000)
}

/**
 * Map MPRIS `Metadata` + `PlaybackStatus` (+ optional `Position`) to {@link NowPlaying}.
 * @see https://specifications.freedesktop.org/mpris-spec/latest/Player_Interface.html
 */
export function parseMprisPlayer(
  busName: string,
  metadata: unknown,
  playbackStatus: unknown,
  position?: unknown,
  capturedAt: number = Date.now()
): NowPlaying | null {
  const meta =
    metadata && typeof metadata === 'object'
      ? (unwrapVariant(metadata) as Record<string, unknown>)
      : {}

  const title =
    stringFromMetadataField(meta['xesam:title']) ?? stringFromMetadataField(meta['mpris:trackid'])
  const artist = stringFromMetadataField(meta['xesam:artist'])
  const album = stringFromMetadataField(meta['xesam:album'])
  const artworkUrl = stringFromMetadataField(meta['mpris:artUrl'])

  const status = String(unwrapVariant(playbackStatus) ?? '')
  const playing = status === 'Playing'
  const paused = status === 'Paused'

  if (!playing && !paused && !title && !artist) {
    return null
  }

  const trackId = stringFromMetadataField(meta['mpris:trackid'])
  const durationMs = microsToMs(meta['mpris:length'])
  const positionMs = position === undefined ? undefined : microsToMs(position)
  const lyrics = stringFromMetadataField(meta['xesam:asText'])

  return {
    title,
    artist,
    album,
    playing,
    source: mprisBusNameToSource(busName),
    artworkUrl,
    ...(trackId ? { trackId } : {}),
    ...(durationMs !== undefined ? { durationMs } : {}),
    ...(positionMs !== undefined ? { positionMs, capturedAt } : {}),
    ...(lyrics ? { lyrics } : {}),
  }
}

const MPRIS_METHODS: Record<MediaCommand, string> = {
  play: 'Play',
  pause: 'Pause',
  playPause: 'PlayPause',
  next: 'Next',
  previous: 'Previous',
}

/** `org.mpris.MediaPlayer2.Player` method for a transport command, or null. */
export function mprisMethodFor(command: MediaCommand): string | null {
  return Object.prototype.hasOwnProperty.call(MPRIS_METHODS, command)
    ? MPRIS_METHODS[command]
    : null
}

/** A `NowPlaying.source` (bus-name suffix) that is safe to append to the MPRIS prefix. */
export function isMediaSource(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*$/.test(value) &&
    value.length <= 128
  )
}

type MprisEntry = { busName: string; nowPlaying: NowPlaying }

/** Prefer actively playing players, then paused, then any MPRIS name. */
export function pickBestMprisEntry(
  entries: { busName: string; nowPlaying: NowPlaying | null }[]
): MprisEntry | null {
  const withData = entries.filter((e) => e.nowPlaying !== null) as MprisEntry[]
  if (withData.length === 0) return null
  return withData.find((e) => e.nowPlaying.playing) ?? withData[0]!
}

/** Prefer actively playing players, then paused, then any MPRIS name. */
export function pickBestMprisPlayer(
  entries: { busName: string; nowPlaying: NowPlaying | null }[]
): NowPlaying | null {
  return pickBestMprisEntry(entries)?.nowPlaying ?? null
}
