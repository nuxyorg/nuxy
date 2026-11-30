import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createMockCore } from '@nuxyorg/extension-sdk/testing'
import type { IslandEvent, IslandLive, NowPlaying } from '@nuxyorg/core'
import { register } from '../backend.ts'

const LRC = '[00:01.00]Hello bright world\n[00:05.00]Second line here\n[00:09.00]'

let core: any
let handlers: Record<string, (payload?: any) => Promise<any>>
let islandListeners: Array<(e: IslandEvent) => void>
let settings: Record<string, unknown>
/** Track the fake player reports; position is extrapolated from `startedAt` while playing. */
type FakePlayer = Omit<NowPlaying, 'positionMs' | 'capturedAt'> & { pos: number; at: number }
let player: FakePlayer | null
/** More players on the bus, after `player`. */
let others: FakePlayer[]
let fetchMock: ReturnType<typeof vi.fn>

function snapshot(fp: FakePlayer): NowPlaying {
  const now = Date.now()
  const { pos, at, ...rest } = fp
  return { ...rest, positionMs: rest.playing ? pos + (now - at) : pos, capturedAt: now }
}

function allPlayers(): NowPlaying[] {
  return [player, ...others].filter((x): x is FakePlayer => !!x).map(snapshot)
}

function other(source: string, extra: Partial<FakePlayer> = {}): FakePlayer {
  return {
    title: `${source} song`,
    artist: 'Other',
    source,
    trackId: `/${source}/1`,
    playing: true,
    pos: 0,
    at: Date.now(),
    ...extra,
  }
}

function play(extra: Partial<NowPlaying> = {}, pos = 0): void {
  player = {
    title: 'Song',
    artist: 'Band',
    source: 'lyra',
    trackId: '/t/1',
    durationMs: 12_000,
    playing: true,
    lyrics: LRC,
    pos,
    at: Date.now(),
    ...extra,
  }
}

const lives = (): (IslandLive | null)[] => core.island.setLive.mock.calls.map((c: any[]) => c[0])
const lastLive = (): IslandLive | null => lives().at(-1) ?? null
const settle = async (ms = 0) => {
  await vi.advanceTimersByTimeAsync(ms)
}

function setup(opts: { settings?: Record<string, unknown> } = {}): void {
  settings = opts.settings ?? {}
  islandListeners = []
  ;({ core, handlers } = createMockCore({
    media: {
      getNowPlaying: vi.fn(async () => null),
      listPlayers: vi.fn(async () => allPlayers()),
      control: vi.fn(async () => true),
      getArtwork: vi.fn(async () => null),
    },
    island: {
      show: vi.fn(),
      dismiss: vi.fn(),
      setStatus: vi.fn(async () => {}),
      setLive: vi.fn(async () => ({ available: true })),
      onAction: vi.fn((cb: (e: IslandEvent) => void) => {
        islandListeners.push(cb)
        return () => {}
      }),
    },
    settings: {
      read: vi.fn(async (key: string) => settings[key] ?? null),
      write: vi.fn(async (key: string, v: unknown) => {
        settings[key] = v
      }),
    },
  }))
  register(core)
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(1_000_000)
  player = null
  others = []
  fetchMock = vi.fn(async () => new Response('null', { status: 404 }))
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('lyra backend', () => {
  it('registers the tool', () => {
    setup()
    expect(core.registry.registerTool).toHaveBeenCalledWith({ name: 'lyra' })
  })

  it('shows the current line with word timings on the track clock', async () => {
    play({}, 1500)
    setup()
    await settle()
    const live = lastLive()!
    expect(live.text).toBe('Hello bright world')
    expect(live.words!.map((w) => w.text)).toEqual(['Hello', 'bright', 'world'])
    expect(live.words![0]!.start).toBe(1000)
    expect(live.clock).toEqual({ elapsed: 1500, at: Date.now(), rate: 1 })
    expect(live.openTool).toBe(false)
    expect(live.actions!.map((a) => [a.id, a.icon])).toEqual([
      ['previous', 'skip-back'],
      ['playPause', 'pause'],
      ['next', 'skip-forward'],
    ])
  })

  it('switches to the next line exactly when it starts', async () => {
    play({}, 1500)
    setup()
    await settle()
    await settle(3400) // pos 4900
    expect(lastLive()!.text).toBe('Hello bright world')
    await settle(150) // pos 5050
    expect(lastLive()!.text).toBe('Second line here')
  })

  it('does not resend while the line and clock still agree', async () => {
    play({}, 1500)
    setup()
    await settle()
    const n = lives().length
    await settle(2500) // two polls, same line
    expect(lives().length).toBe(n)
  })

  it('freezes the clock and offers play while paused', async () => {
    play({ playing: false }, 6000)
    setup()
    await settle()
    expect(lastLive()).toMatchObject({
      text: 'Second line here',
      clock: { elapsed: 6000, rate: 0 },
    })
    expect(lastLive()!.actions![1]).toMatchObject({ id: 'playPause', icon: 'play' })
  })

  it('a break between lines keeps only the header', async () => {
    play({}, 9500)
    setup()
    await settle()
    expect(lastLive()).toMatchObject({ text: '', title: 'Song', subtitle: 'Band', icon: 'music' })
    expect(lastLive()!.words).toBeUndefined()
  })

  it('sends the track as the card header', async () => {
    play({}, 1500)
    setup()
    await settle()
    expect(lastLive()).toMatchObject({ title: 'Song', subtitle: 'Band', icon: 'music' })
  })

  it('loads the cover once per track and resends with it', async () => {
    play({ artworkUrl: 'file:///tmp/a.png' }, 1500)
    setup()
    core.media.getArtwork.mockResolvedValue('data:image/png;base64,QQ==')
    await settle()
    await settle()
    expect(core.media.getArtwork).toHaveBeenCalledWith({ source: 'lyra' })
    expect(lastLive()).toMatchObject({
      text: 'Hello bright world',
      artwork: 'data:image/png;base64,QQ==',
    })
    await settle(3000)
    expect(core.media.getArtwork).toHaveBeenCalledTimes(1)
  })

  it('reloads the cover when the player changes its art url', async () => {
    play({ artworkUrl: 'file:///tmp/a.png' }, 1500)
    setup()
    await settle()
    player!.artworkUrl = 'https://img/b.jpg'
    await settle(1000)
    expect(core.media.getArtwork).toHaveBeenCalledTimes(2)
  })

  it('applies the lyrics offset setting', async () => {
    play({}, 4600)
    setup({ settings: { offsetMs: 500 } })
    await settle()
    expect(lastLive()!.text).toBe('Second line here')
    expect(lastLive()!.clock!.elapsed).toBe(5100)
  })

  it('clears the island when nothing plays', async () => {
    play({}, 1500)
    setup()
    await settle()
    player = null
    await settle(1000)
    expect(lastLive()).toBeNull()
  })

  it('ignores other players when one is configured', async () => {
    play({ source: 'firefox.instance_1' }, 1500)
    setup({ settings: { player: 'lyra' } })
    await settle()
    expect(lives().filter(Boolean)).toEqual([])
    play({ source: 'lyra.instance_2' }, 1500)
    await settle(3000)
    expect(lastLive()!.text).toBe('Hello bright world')
  })

  it('keeps the island empty when turned off', async () => {
    play({}, 1500)
    setup({ settings: { island: false } })
    await settle()
    expect(lives().filter(Boolean)).toEqual([])
  })

  it('looks lyrics up on LRCLIB when the player has none, once per track', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.includes('/api/get')
        ? new Response(JSON.stringify({ duration: 12, syncedLyrics: LRC }), { status: 200 })
        : new Response('[]', { status: 200 })
    )
    play({ lyrics: undefined }, 1500)
    setup()
    await settle()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toContain('https://lrclib.net/api/get?')
    expect(url).toContain('track_name=Song')
    expect(init.headers['User-Agent']).toMatch(/Nuxy/)
    expect(lastLive()!.text).toBe('Hello bright world')
    await settle(5000)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect((await handlers.state()).source).toBe('lrclib')
  })

  it('falls back to LRCLIB search, then to the track line', async () => {
    play({ lyrics: undefined }, 1500)
    setup()
    await settle()
    expect(fetchMock.mock.calls.map((c) => String(c[0]).includes('/api/search'))).toEqual([
      false,
      true,
    ])
    expect(lastLive()).toMatchObject({ text: '', title: 'Song' })
    expect((await handlers.state()).status).toBe('none')
  })

  it('a network failure leaves the track line', async () => {
    fetchMock.mockRejectedValue(new Error('offline'))
    play({ lyrics: undefined }, 1500)
    setup()
    await settle()
    expect(lastLive()).toMatchObject({ text: '', title: 'Song' })
  })

  it('island click toggles playback on that player; buttons send their command', async () => {
    play({}, 1500)
    setup()
    await settle()
    islandListeners.forEach((l) => l({ id: 'live', clicked: true }))
    islandListeners.forEach((l) => l({ id: 'live', action: 'next' }))
    islandListeners.forEach((l) => l({ id: 'other', action: 'next' }))
    await settle()
    expect(core.media.control.mock.calls).toEqual([
      ['playPause', { source: 'lyra' }],
      ['next', { source: 'lyra' }],
    ])
  })

  it('state reports the track, lyrics and settings', async () => {
    play({}, 1500)
    setup()
    await settle()
    const s = await handlers.state()
    expect(s).toMatchObject({ status: 'synced', source: 'player', offsetMs: 0, island: true })
    expect(s.track).toMatchObject({ title: 'Song', positionMs: 1500 })
    expect(s.lines.map((l: any) => l.text)).toEqual(['Hello bright world', 'Second line here', ''])
    expect(s.now).toBe(Date.now())
  })

  it('control validates the command', async () => {
    play({}, 1500)
    setup()
    await settle()
    await expect(handlers.control({ command: 'previous' })).resolves.toBe(true)
    expect(core.media.control).toHaveBeenLastCalledWith('previous', { source: 'lyra' })
    await expect(handlers.control({ command: 'rm' })).rejects.toThrow(/command/)
  })

  it('toggleIsland flips the setting and clears the island', async () => {
    play({}, 1500)
    setup()
    await settle()
    await expect(handlers.toggleIsland()).resolves.toBe(false)
    expect(settings.island).toBe(false)
    expect(lastLive()).toBeNull()
    await expect(handlers.toggleIsland()).resolves.toBe(true)
    expect(lastLive()!.text).toBe('Hello bright world')
  })

  it('stays on a paused player even while another one plays', async () => {
    play({}, 1500)
    others = [other('firefox.instance_1')]
    setup()
    await settle()
    expect(lastLive()).toMatchObject({ title: 'Song' })
    player!.playing = false
    await settle(1000)
    expect(lastLive()).toMatchObject({ title: 'Song', clock: { rate: 0 } })
    expect(lastLive()!.actions![1]).toMatchObject({ icon: 'play' })
  })

  it('follows a player that starts playing while the selected one is paused', async () => {
    play({ playing: false }, 1500)
    others = [other('firefox.instance_1', { playing: false })]
    setup()
    await settle()
    expect(lastLive()).toMatchObject({ title: 'Song' })
    others[0]!.playing = true
    others[0]!.at = Date.now()
    await settle(1000)
    expect(lastLive()).toMatchObject({ title: 'firefox.instance_1 song' })
  })

  it('the wheel steps through players and the card shows where it is', async () => {
    play({}, 1500)
    others = [other('firefox.instance_1')]
    setup()
    await settle()
    expect(lastLive()).toMatchObject({ title: 'Song', pager: { index: 0, count: 2 } })
    islandListeners.forEach((l) => l({ id: 'live', scroll: 1 }))
    await settle()
    expect(lastLive()).toMatchObject({
      title: 'firefox.instance_1 song',
      pager: { index: 1, count: 2 },
    })
    // The manual choice sticks across polls although Lyra is also playing.
    await settle(3000)
    expect(lastLive()).toMatchObject({ title: 'firefox.instance_1 song' })
    islandListeners.forEach((l) => l({ id: 'live', scroll: 1 }))
    await settle()
    expect(lastLive()).toMatchObject({ title: 'Song', pager: { index: 0, count: 2 } })
  })

  it('controls go to the shown player', async () => {
    play({}, 1500)
    others = [other('firefox.instance_1')]
    setup()
    await settle()
    islandListeners.forEach((l) => l({ id: 'live', scroll: -1 }))
    islandListeners.forEach((l) => l({ id: 'live', clicked: true }))
    await settle()
    expect(core.media.control).toHaveBeenLastCalledWith('playPause', {
      source: 'firefox.instance_1',
    })
  })

  it('a single player has no pager', async () => {
    play({}, 1500)
    setup()
    await settle()
    expect(lastLive()!.pager).toBeUndefined()
  })

  it('state lists the players and selectPlayer moves the selection', async () => {
    play({}, 1500)
    others = [other('firefox.instance_1')]
    setup()
    await settle()
    const s = await handlers.state()
    expect(s.players.map((x: any) => [x.source, x.name])).toEqual([
      ['lyra', 'Lyra'],
      ['firefox.instance_1', 'Firefox'],
    ])
    expect(s.selected).toBe('lyra')
    await expect(handlers.selectPlayer({ step: 1 })).resolves.toBe('firefox.instance_1')
    expect((await handlers.state()).track.title).toBe('firefox.instance_1 song')
    await expect(handlers.selectPlayer({ step: 3 })).rejects.toThrow(/step|source/)
  })
})
