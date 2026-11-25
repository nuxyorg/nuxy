import { kernelLogger } from '@nuxyorg/core'
import type { MediaCommand, MediaControlOptions } from '@nuxyorg/core'
import type { MediaPlatform, NowPlaying } from './types.js'
import { createPlatformMediaProvider } from './platforms/index.js'
import { loadArtwork } from './artwork.js'

export type { NowPlaying, MediaPlatform } from './types.js'

const log = kernelLogger.child('Media')

let provider = createPlatformMediaProvider()

export function platformId(): MediaPlatform {
  return provider.platform
}

/** Replace provider (tests) or refresh after hot reload. */
export function setMediaProvider(next: ReturnType<typeof createPlatformMediaProvider>): void {
  provider = next
}

/** Currently playing track metadata for the active platform backend. */
export async function getNowPlaying(): Promise<NowPlaying | null> {
  log.silly(`getNowPlaying via ${provider.platform}`)
  return provider.getNowPlaying()
}

/** Sends a transport command; false when the platform or no player handled it. */
export async function controlMedia(
  command: MediaCommand,
  options: MediaControlOptions = {}
): Promise<boolean> {
  if (!provider.control) return false
  log.silly(`control ${command} via ${provider.platform}`)
  return provider.control(command, options.source)
}

/** Cover of the playing track (or of `options.source`'s) as a 96 px PNG data URL. */
export async function getArtwork(options: MediaControlOptions = {}): Promise<string | null> {
  const np = await provider.getNowPlaying(options.source)
  return np?.artworkUrl ? loadArtwork(np.artworkUrl) : null
}

/** Every player with a track; platforms without a list give the single now-playing track. */
export async function listPlayers(): Promise<NowPlaying[]> {
  if (provider.listPlayers) return provider.listPlayers()
  const np = await provider.getNowPlaying()
  return np ? [np] : []
}
