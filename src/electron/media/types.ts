import type { MediaCommand, NowPlaying } from '@nuxyorg/core'

export type { NowPlaying }

export type MediaPlatform = 'linux' | 'darwin' | 'win32' | 'unsupported'

/** Platform-specific now-playing backend (MPRIS, macOS MediaPlayer, Windows SMTC). */
export interface MediaPlatformProvider {
  readonly platform: MediaPlatform
  /** `source` limits the lookup to that player (`NowPlaying.source`). */
  getNowPlaying(source?: string): Promise<NowPlaying | null>
  /** Every player that reports a track (Linux: one per MPRIS bus name). */
  listPlayers?(): Promise<NowPlaying[]>
  /** Transport control; `source` picks the player. Missing = unsupported on this platform. */
  control?(command: MediaCommand, source?: string): Promise<boolean>
}
