import { kernelLogger } from '@nuxyorg/core'
import type { NowPlaying } from '../../types.js'
import type { MediaCommand } from '@nuxyorg/core'
import {
  isMediaSource,
  mprisMethodFor,
  parseMprisPlayer,
  pickBestMprisEntry,
} from '../../parse-mpris.js'

const log = kernelLogger.child('Media:linux:mpris')

const MPRIS_PREFIX = 'org.mpris.MediaPlayer2.'
const PLAYER_PATH = '/org/mpris/MediaPlayer2'
const PLAYER_IFACE = 'org.mpris.MediaPlayer2.Player'
const PROPS_IFACE = 'org.freedesktop.DBus.Properties'

type DbusModule = typeof import('dbus-next')
type MessageBus = ReturnType<DbusModule['sessionBus']>

let sessionBus: MessageBus | null = null
let connectPromise: Promise<MessageBus> | null = null

async function getSessionBus(): Promise<MessageBus> {
  if (sessionBus) return sessionBus
  if (!connectPromise) {
    connectPromise = (async () => {
      const dbus: DbusModule = await import('dbus-next')
      const bus = dbus.sessionBus()
      bus.on('error', (err: Error) => {
        log.warn('Session bus error', { message: err.message })
      })
      sessionBus = bus
      return bus
    })()
  }
  return connectPromise
}

async function listMprisBusNames(): Promise<string[]> {
  const bus = await getSessionBus()
  const obj = await bus.getProxyObject('org.freedesktop.DBus', '/org/freedesktop/DBus')
  const dbusIface = obj.getInterface('org.freedesktop.DBus')
  const names: string[] = await dbusIface.ListNames()
  return names.filter((n) => n.startsWith(MPRIS_PREFIX))
}

async function queryPlayer(busName: string): Promise<NowPlaying | null> {
  const bus = await getSessionBus()
  const obj = await bus.getProxyObject(busName, PLAYER_PATH)
  const props = obj.getInterface(PROPS_IFACE)
  const [playbackStatus, metadata, position] = await Promise.all([
    props.Get(PLAYER_IFACE, 'PlaybackStatus'),
    props.Get(PLAYER_IFACE, 'Metadata'),
    // Optional in practice: some players do not implement Position.
    props.Get(PLAYER_IFACE, 'Position').catch(() => undefined),
  ])
  return parseMprisPlayer(busName, metadata, playbackStatus, position, Date.now())
}

async function queryAll(players: string[]) {
  return Promise.all(
    players.map(async (busName) => {
      try {
        return { busName, nowPlaying: await queryPlayer(busName) }
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err)
        log.silly(`Skipping MPRIS player ${busName}`, { error: message })
        return { busName, nowPlaying: null }
      }
    })
  )
}

/** Calls a Player transport method on `source` (or the player getNowPlaying would pick). */
export async function controlMpris(command: MediaCommand, source?: string): Promise<boolean> {
  const method = mprisMethodFor(command)
  if (!method) return false
  if (source !== undefined && !isMediaSource(source)) return false
  try {
    const players = await listMprisBusNames()
    let busName: string | undefined
    if (source !== undefined) {
      busName = players.find((n) => n === MPRIS_PREFIX + source)
    } else {
      busName = pickBestMprisEntry(await queryAll(players))?.busName
    }
    if (!busName) return false
    const bus = await getSessionBus()
    const obj = await bus.getProxyObject(busName, PLAYER_PATH)
    const player = obj.getInterface(PLAYER_IFACE) as unknown as Record<string, () => Promise<void>>
    await player[method]!()
    return true
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err)
    log.warn(`MPRIS ${command} failed`, { error: message })
    return false
  }
}

/** Read now-playing metadata from the session MPRIS bus (D-Bus). */
export async function getMprisNowPlaying(source?: string): Promise<NowPlaying | null> {
  if (source !== undefined && !isMediaSource(source)) return null
  try {
    const all = await listMprisBusNames()
    const players = source === undefined ? all : all.filter((n) => n === MPRIS_PREFIX + source)
    if (players.length === 0) {
      log.silly('No MPRIS media players on session bus')
      return null
    }

    return pickBestMprisEntry(await queryAll(players))?.nowPlaying ?? null
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err)
    log.warn('MPRIS query failed', { error: message })
    return null
  }
}

/** Every MPRIS player that reports a track, in bus-name order. */
export async function listMprisPlayers(): Promise<NowPlaying[]> {
  try {
    const players = (await listMprisBusNames()).sort()
    return (await queryAll(players))
      .map((e) => e.nowPlaying)
      .filter((np): np is NowPlaying => np !== null)
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err)
    log.warn('MPRIS list failed', { error: message })
    return []
  }
}
