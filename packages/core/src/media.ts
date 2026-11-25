/** Currently playing media metadata exposed to extensions via `core.media`. */
export interface NowPlaying {
  title?: string
  artist?: string
  album?: string
  playing: boolean
  /** Human-readable player id, e.g. `spotify`, `firefox`. Pass it to `core.media.control`. */
  source?: string
  artworkUrl?: string
  /** Player's id for the current track (MPRIS `mpris:trackid`); changes with the track. */
  trackId?: string
  /** Track length in ms, when the player reports it. */
  durationMs?: number
  /** Playback position in ms at `capturedAt`, when the player reports it. */
  positionMs?: number
  /** Epoch ms at which `positionMs` was read; extrapolate with `Date.now() - capturedAt`. */
  capturedAt?: number
  /** Lyrics the player puts in its metadata (MPRIS `xesam:asText`); may be LRC. */
  lyrics?: string
}

/** Transport commands for `core.media.control`. */
export type MediaCommand = 'play' | 'pause' | 'playPause' | 'next' | 'previous'

export const MEDIA_COMMANDS: readonly MediaCommand[] = [
  'play',
  'pause',
  'playPause',
  'next',
  'previous',
]

export interface MediaControlOptions {
  /** `NowPlaying.source` of the player to control. Default: the player `getNowPlaying` picks. */
  source?: string
}
