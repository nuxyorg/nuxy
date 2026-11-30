import type { NowPlaying } from '@nuxyorg/core'

export interface LyricWord {
  text: string
  /** ms on the track. */
  start: number
  end: number
}

export interface LyricLine {
  text: string
  /** ms on the track. */
  start: number
  /** Start of the next line (or the end of the track). */
  end: number
  /** Empty for a break (a timed empty line). */
  words: LyricWord[]
  /** `word`: timings from the file (enhanced LRC); `estimated`: spread over the line. */
  timing: 'word' | 'estimated'
}

export interface Lyrics {
  synced: boolean
  lines: LyricLine[]
  /** Untimed lyrics, when that is all there is. */
  plain: string[]
}

export type LyricsSource = 'player' | 'lrclib'

export type LyraStatus = 'idle' | 'loading' | 'synced' | 'plain' | 'none'

/** What the backend knows; the tool polls it with the `state` channel. */
export interface PlayerSummary {
  source: string
  /** `firefox.instance_1` → `Firefox`. */
  name: string
  title?: string
  artist?: string
  playing: boolean
  /** MPRIS vs Home Assistant (Spec 11 picker). */
  kind?: 'mpris' | 'ha'
}

export interface LyraState {
  track: NowPlaying | null
  /** Players Lyra can follow (wheel on the island / Ctrl+↑↓ in the tool). */
  players: PlayerSummary[]
  /** `source` of the followed player. */
  selected: string | null
  status: LyraStatus
  source: LyricsSource | null
  lines: LyricLine[]
  plain: string[]
  /** Lyrics offset from settings, ms (positive = lyrics earlier). */
  offsetMs: number
  island: boolean
  /** Cover art data URL when available (player bar). */
  artwork?: string | null
  /** `Date.now()` of the backend when it answered; clocks in the tool are relative to it. */
  now: number
}

export type LyraCommand = 'playPause' | 'next' | 'previous'

export interface ControlPayload {
  command: LyraCommand
}

/** Track query for LRCLIB. */
export interface TrackQuery {
  title: string
  artist: string
  album?: string
  durationMs?: number
}
