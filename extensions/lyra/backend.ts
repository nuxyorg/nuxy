import type { CoreContext } from '@nuxyorg/extension-sdk'
import type { IslandEvent, IslandLive, IslandLiveAction, NowPlaying } from '@nuxyorg/core'
import { ISLAND_LIVE_ID } from '@nuxyorg/core'
import type {
  ControlPayload,
  LyraCommand,
  LyraState,
  LyraStatus,
  Lyrics,
  LyricsSource,
} from './types.ts'
import { parseLyrics } from './utils/lrc.ts'
import { lrclibGetUrl, lrclibSearchUrl, pickLrclibResult } from './utils/lrclib.ts'
import { lineIndexAt, positionAt, trackKey } from './utils/sync.ts'
import { choosePlayer, playerName, stepPlayer } from './utils/players.ts'
import { haEntityIdFromSource, haPlayerToNowPlaying, isHaSource } from './utils/ha-media.ts'

/** Poll while a player is up; slower while nothing plays. */
export const POLL_MS = 1000
export const IDLE_POLL_MS = 3000
/** Re-read settings every this many polls (the Settings tool writes them). */
const SETTINGS_EVERY = 5
/** Resend the clock when the player drifted further than this from what the island runs on. */
const DRIFT_MS = 250
const FETCH_TIMEOUT_MS = 8000
const CACHE_MAX = 50
const USER_AGENT = 'Nuxy-Lyra/1.0 (+https://github.com/nuxyorg)'
const COMMANDS: readonly LyraCommand[] = ['playPause', 'next', 'previous']

interface Settings {
  player: string
  island: boolean
  offsetMs: number
  lyricsSource: 'auto' | 'player' | 'lrclib'
}

interface Sent {
  key: string
  clock?: { elapsed: number; at: number; rate: number }
}

export function register(core: CoreContext): void {
  core.registry.registerTool({ name: 'lyra' })

  const t = (key: string): string => core.i18n.t(key)

  let settings: Settings = { player: '', island: true, offsetMs: 0, lyricsSource: 'auto' }
  let np: NowPlaying | null = null
  /** Every player (after the `player` setting filter) and the one Lyra follows. */
  let players: NowPlaying[] = []
  let selected: string | null = null
  const wasPlaying = new Map<string, boolean>()
  let key: string | null = null
  let lyrics: Lyrics | null = null
  let status: LyraStatus = 'idle'
  let source: LyricsSource | null = null
  let sent: Sent | null = null
  let lineTimer: ReturnType<typeof setTimeout> | null = null
  let pollTimer: ReturnType<typeof setTimeout> | null = null
  let polls = 0
  let generation = 0
  const cache = new Map<string, { lyrics: Lyrics; source: LyricsSource | null }>()
  /** Cover of the current track (96 px data URL) and the art url it came from. */
  let artwork: string | null = null
  let artworkUrl: string | undefined
  let artworkSeq = 0

  async function readSettings(): Promise<void> {
    const read = async <T>(k: string): Promise<T | null> => {
      try {
        return await core.settings.read<T>(k)
      } catch {
        return null
      }
    }
    const [player, island, offset, lyricsSource] = await Promise.all([
      read<string>('player'),
      read<boolean>('island'),
      read<string | number>('offsetMs'),
      read<string>('lyricsSource'),
    ])
    const offsetMs = Number(offset ?? 0)
    settings = {
      player: typeof player === 'string' ? player.trim().toLowerCase() : '',
      island: island !== false,
      offsetMs: Number.isFinite(offsetMs) ? offsetMs : 0,
      lyricsSource: lyricsSource === 'player' || lyricsSource === 'lrclib' ? lyricsSource : 'auto',
    }
  }

  function wanted(track: NowPlaying): boolean {
    if (!settings.player) return true
    const src = (track.source ?? '').toLowerCase()
    return src === settings.player || src.startsWith(settings.player + '.')
  }

  // ── Lyrics lookup ───────────────────────────────────────────────────────────

  async function fetchJson(url: string): Promise<unknown> {
    const res = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    })
    if (!res.ok) return null
    return res.json()
  }

  async function fromLrclib(track: NowPlaying): Promise<Lyrics | null> {
    if (!track.title || !track.artist) return null
    const q = {
      title: track.title,
      artist: track.artist,
      album: track.album,
      durationMs: track.durationMs,
    }
    let hit = pickLrclibResult(await fetchJson(lrclibGetUrl(q)), track.durationMs)
    if (!hit?.synced) {
      const found = pickLrclibResult(await fetchJson(lrclibSearchUrl(q)), track.durationMs)
      if (found && (found.synced || !hit)) hit = found
    }
    return hit ? parseLyrics(hit.text, track.durationMs) : null
  }

  async function lookup(
    track: NowPlaying
  ): Promise<{ lyrics: Lyrics; source: LyricsSource } | null> {
    const mode = settings.lyricsSource
    const own = track.lyrics ? parseLyrics(track.lyrics, track.durationMs) : null
    if (mode !== 'lrclib' && own?.synced) return { lyrics: own, source: 'player' }
    if (mode !== 'player') {
      try {
        const remote = await fromLrclib(track)
        if (remote) return { lyrics: remote, source: 'lrclib' }
      } catch (err) {
        core.logger.warn('lyra: LRCLIB lookup failed', err)
      }
    }
    return own && (own.synced || own.plain.length) ? { lyrics: own, source: 'player' } : null
  }

  async function load(track: NowPlaying, k: string): Promise<void> {
    const gen = ++generation
    const cached = cache.get(k)
    const found = cached ?? (await lookup(track))
    if (gen !== generation) return
    if (!cached) {
      cache.set(k, found ?? { lyrics: { synced: false, lines: [], plain: [] }, source: null })
      while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!)
    }
    lyrics = found?.lyrics ?? null
    source = found?.source ?? null
    status = !lyrics ? 'none' : lyrics.synced ? 'synced' : lyrics.plain.length ? 'plain' : 'none'
    sync(true)
  }

  // ── Island ──────────────────────────────────────────────────────────────────

  function actions(playing: boolean): IslandLiveAction[] {
    return [
      { id: 'previous', label: t('actions.previous'), icon: 'skip-back' },
      playing
        ? { id: 'playPause', label: t('actions.pause'), icon: 'pause' }
        : { id: 'playPause', label: t('actions.play'), icon: 'play' },
      { id: 'next', label: t('actions.next'), icon: 'skip-forward' },
    ]
  }

  /** Card header: title / artist / cover. */
  function header(
    track: NowPlaying
  ): Pick<IslandLive, 'title' | 'subtitle' | 'artwork' | 'icon' | 'pager'> {
    const index = players.findIndex((p) => p.source === track.source)
    return {
      title: track.title || t('island.unknown'),
      ...(track.artist ? { subtitle: track.artist } : {}),
      ...(artwork ? { artwork } : {}),
      icon: 'music',
      ...(players.length > 1 && index >= 0 && players.length <= 9
        ? { pager: { index, count: players.length } }
        : {}),
    }
  }

  async function loadArtwork(track: NowPlaying): Promise<void> {
    const seq = ++artworkSeq
    let cover: string | null = null
    try {
      cover = await core.media.getArtwork(track.source ? { source: track.source } : {})
    } catch (err) {
      core.logger.warn('lyra: artwork failed', err)
    }
    if (seq !== artworkSeq) return
    artwork = cover
    sync(true)
  }

  function push(live: IslandLive | null, sentKey: string | null): void {
    sent = sentKey === null ? null : { key: sentKey, clock: live?.clock }
    core.island
      .setLive(live)
      .catch((err: unknown) => core.logger.warn('lyra: island update failed', err))
  }

  function clearLineTimer(): void {
    if (lineTimer) clearTimeout(lineTimer)
    lineTimer = null
  }

  /** Brings the island in line with the player; `force` resends even when nothing changed. */
  function sync(force = false): void {
    clearLineTimer()
    if (!np || !settings.island) {
      if (sent !== null || force) push(null, null)
      return
    }
    const now = Date.now()
    const raw = positionAt(np, now)
    const rate = np.playing ? 1 : 0
    const acts = actions(np.playing)
    const head = header(np)
    const headKey = `${head.title}|${head.subtitle ?? ''}|${artworkSeq}:${artwork ? 1 : 0}|${head.pager?.index ?? ''}/${head.pager?.count ?? ''}`

    if (lyrics?.synced && raw !== null) {
      const pos = raw + settings.offsetMs
      const idx = lineIndexAt(lyrics.lines, pos)
      const line = idx >= 0 ? lyrics.lines[idx] : undefined
      const next = lyrics.lines[idx + 1]
      if (next && np.playing) {
        lineTimer = setTimeout(() => sync(), Math.max(0, next.start - pos) + 1)
      }
      const clock = { elapsed: pos, at: now, rate }
      if (line?.text) {
        const k = `line:${idx}:${rate}:${headKey}`
        const drift = sent?.clock
          ? Math.abs(sent.clock.elapsed + (now - sent.clock.at) * sent.clock.rate - pos)
          : Infinity
        if (force || sent?.key !== k || drift > DRIFT_MS) {
          push(
            { ...head, text: line.text, words: line.words, clock, actions: acts, openTool: false },
            k
          )
        }
        return
      }
    }

    const k = `track:${rate}:${headKey}`
    if (force || sent?.key !== k) {
      push({ ...head, text: '', actions: acts, openTool: false }, k)
    }
  }

  // ── Polling ─────────────────────────────────────────────────────────────────

  /** Follows `next` (the selected player's track): resets lyrics on a new track. */
  function follow(next: NowPlaying | null): void {
    np = next
    const k = next ? trackKey(next) : null
    if (k !== key) {
      key = k
      lyrics = null
      source = null
      status = k ? 'loading' : 'idle'
      generation++
      artwork = null
      artworkUrl = undefined
      artworkSeq++
      if (next && k) void load(next, k)
    }
    if (next && next.artworkUrl !== artworkUrl) {
      // Players often set the cover a moment after the track changes.
      artworkUrl = next.artworkUrl
      if (artworkUrl) void loadArtwork(next)
    }
  }

  function select(sourceId: string | null): void {
    selected = sourceId
    follow(players.find((p) => p.source === sourceId) ?? null)
    sync()
  }

  const haNames = new Map<string, string>()
  const haVolumes = new Map<string, number>()

  async function listHaPlayers(): Promise<NowPlaying[]> {
    try {
      const res = await core.extensions.invoke('com.nuxy.home-assistant', 'media.list', {})
      if (!res.success) return []
      const playersRaw = (res.data as { players?: unknown } | undefined)?.players
      if (!Array.isArray(playersRaw)) return []
      haNames.clear()
      haVolumes.clear()
      return playersRaw
        .filter((p): p is Record<string, unknown> => !!p && typeof p === 'object')
        .map((p) => {
          const entityId = String(p.entityId ?? '')
          const name = String(p.name ?? entityId)
          const np = haPlayerToNowPlaying({
            entityId,
            name,
            state: String(p.state ?? ''),
            title: (p.title as string | null) ?? null,
            artist: (p.artist as string | null) ?? null,
            album: (p.album as string | null) ?? null,
            duration: typeof p.duration === 'number' ? p.duration : null,
            position: typeof p.position === 'number' ? p.position : null,
            positionUpdatedAt: typeof p.positionUpdatedAt === 'string' ? p.positionUpdatedAt : null,
            volume: typeof p.volume === 'number' ? p.volume : null,
          })
          if (np.source) {
            haNames.set(np.source, name)
            if (typeof p.volume === 'number' && Number.isFinite(p.volume)) {
              haVolumes.set(np.source, p.volume)
            }
          }
          return np
        })
        .filter((p) => !!p.source && p.source !== 'ha:')
    } catch {
      return []
    }
  }

  async function poll(): Promise<void> {
    pollTimer = null
    if (polls++ % SETTINGS_EVERY === 0) await readSettings()
    let list: NowPlaying[] = []
    try {
      list = (await core.media.listPlayers()).filter(wanted)
    } catch (err) {
      core.logger.warn('lyra: player list failed', err)
    }
    const ha = await listHaPlayers()
    list = [...list, ...ha.filter(wanted)]
    players = list
    selected = choosePlayer(list, selected, wasPlaying)
    wasPlaying.clear()
    for (const p of list) wasPlaying.set(p.source ?? '', p.playing)
    follow(list.find((p) => p.source === selected) ?? null)
    sync()
    if (pollTimer === null) pollTimer = setTimeout(() => void poll(), np ? POLL_MS : IDLE_POLL_MS)
  }

  async function control(command: LyraCommand): Promise<boolean> {
    const source = np?.source
    if (source && isHaSource(source)) {
      const entityId = haEntityIdFromSource(source)
      if (!entityId) return false
      const action =
        command === 'playPause' ? 'play_pause' : command === 'next' ? 'next' : 'previous'
      try {
        await core.extensions.invoke('com.nuxy.home-assistant', 'media.control', {
          entityId,
          action,
        })
      } catch (err) {
        core.logger.warn('lyra: HA media control failed', err)
        return false
      }
      if (pollTimer) clearTimeout(pollTimer)
      pollTimer = setTimeout(() => void poll(), 200)
      return true
    }
    const options = source ? { source } : {}
    const ok = await core.media.control(command, options)
    // Players update their state shortly after a command; look again soon.
    if (pollTimer) clearTimeout(pollTimer)
    pollTimer = setTimeout(() => void poll(), 200)
    return ok
  }

  core.island.onAction((e: IslandEvent) => {
    if (e.id !== ISLAND_LIVE_ID) return
    if (e.scroll) {
      if (players.length > 1) select(stepPlayer(players, selected, e.scroll))
      return
    }
    const command = e.clicked ? 'playPause' : (e.action as LyraCommand | undefined)
    if (command && COMMANDS.includes(command)) {
      void control(command).catch((err) => core.logger.warn('lyra: control failed', err))
    }
  })

  // ── IPC ─────────────────────────────────────────────────────────────────────

  core.ipc.handle(
    'state',
    async (): Promise<LyraState> => ({
      track: np,
      status,
      source,
      players: players.map((p) => ({
        source: p.source ?? '',
        name: haNames.get(p.source ?? '') ?? playerName(p.source),
        title: p.title,
        artist: p.artist,
        playing: p.playing,
        kind: isHaSource(p.source) ? ('ha' as const) : ('mpris' as const),
      })),
      selected,
      lines: lyrics?.lines ?? [],
      plain: lyrics?.plain ?? [],
      offsetMs: settings.offsetMs,
      island: settings.island,
      artwork,
      now: Date.now(),
    })
  )

  core.ipc.handle('control', async (payload: unknown): Promise<boolean> => {
    const command = (payload as Partial<ControlPayload> | null)?.command
    if (!command || !COMMANDS.includes(command)) {
      throw new Error(`control: command must be one of ${COMMANDS.join(' | ')}`)
    }
    return control(command)
  })

  core.ipc.handle('selectPlayer', async (payload: unknown): Promise<string | null> => {
    const p = (payload ?? {}) as { step?: unknown; source?: unknown }
    if (typeof p.source === 'string' && p.source) {
      const hit = players.find((x) => x.source === p.source)
      if (hit?.source) select(hit.source)
      else if (p.source.startsWith('ha:') || p.source.includes('.')) {
        // Prefer exact; also accept bare media_player.* from HA's L key.
        const want = p.source.startsWith('ha:') ? p.source : `ha:${p.source}`
        const ha = players.find((x) => x.source === want)
        if (ha?.source) select(ha.source)
      }
      return selected
    }
    const step = p.step
    if (step !== 1 && step !== -1) throw new Error('selectPlayer: step must be 1 | -1 | source')
    if (players.length > 1) select(stepPlayer(players, selected, step))
    return selected
  })

  core.ipc.handle('toggleIsland', async (): Promise<boolean> => {
    const island = !settings.island
    await core.settings.write('island', island)
    settings = { ...settings, island }
    sync(true)
    return island
  })

  core.ipc.handle('volume', async (payload: unknown): Promise<boolean> => {
    const delta = (payload as { delta?: unknown } | null)?.delta
    if (typeof delta !== 'number' || !Number.isFinite(delta)) {
      throw new Error('volume: delta must be a number')
    }
    const source = np?.source
    if (!source || !isHaSource(source)) return false
    const entityId = haEntityIdFromSource(source)
    if (!entityId) return false
    const current = haVolumes.get(source) ?? 0.5
    const level = Math.min(1, Math.max(0, current + delta))
    haVolumes.set(source, level)
    try {
      await core.extensions.invoke('com.nuxy.home-assistant', 'media.control', {
        entityId,
        action: 'volume_set',
        volume: level,
      })
    } catch (err) {
      core.logger.warn('lyra: HA volume failed', err)
      return false
    }
    if (pollTimer) clearTimeout(pollTimer)
    pollTimer = setTimeout(() => void poll(), 200)
    return true
  })

  void poll()
}
