import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NowPlaying } from './types.js'

const mockGetNowPlaying = vi.fn<() => Promise<NowPlaying | null>>()

vi.mock('./platforms/index.js', () => ({
  createPlatformMediaProvider: () => ({
    platform: 'linux',
    getNowPlaying: mockGetNowPlaying,
  }),
}))

const mockLoadArtwork = vi.fn<(url: string) => Promise<string | null>>()
vi.mock('./artwork.js', () => ({ loadArtwork: mockLoadArtwork }))

// Import after mock so the module picks up the mocked provider
const { getNowPlaying, platformId, setMediaProvider, controlMedia, getArtwork, listPlayers } =
  await import('./index.js')

describe('platformId', () => {
  it('returns the platform of the active provider', () => {
    expect(platformId()).toBe('linux')
  })
})

describe('getNowPlaying', () => {
  beforeEach(() => {
    mockGetNowPlaying.mockReset()
  })

  it('returns null when no media is playing', async () => {
    mockGetNowPlaying.mockResolvedValue(null)
    await expect(getNowPlaying()).resolves.toBeNull()
  })

  it('returns NowPlaying data from the provider', async () => {
    const track: NowPlaying = {
      title: 'Bohemian Rhapsody',
      artist: 'Queen',
      album: 'A Night at the Opera',
      playing: true,
      source: 'spotify',
    }
    mockGetNowPlaying.mockResolvedValue(track)
    const result = await getNowPlaying()
    expect(result).toEqual(track)
  })

  it('propagates provider rejection as a rejected promise', async () => {
    mockGetNowPlaying.mockRejectedValue(new Error('dbus error'))
    await expect(getNowPlaying()).rejects.toThrow('dbus error')
  })
})

describe('setMediaProvider', () => {
  afterEach(() => {
    // Restore default mock provider
    setMediaProvider({ platform: 'linux', getNowPlaying: mockGetNowPlaying })
  })

  it('swaps the active provider so platformId reflects new platform', () => {
    setMediaProvider({ platform: 'darwin', getNowPlaying: vi.fn().mockResolvedValue(null) })
    expect(platformId()).toBe('darwin')
  })

  it('getNowPlaying uses the new provider after swap', async () => {
    const fakeTrack: NowPlaying = { title: 'Switched', playing: false, source: 'test' }
    setMediaProvider({
      platform: 'win32',
      getNowPlaying: vi.fn().mockResolvedValue(fakeTrack),
    })
    const result = await getNowPlaying()
    expect(result?.title).toBe('Switched')
  })

  it('setting provider to unsupported returns null from getNowPlaying', async () => {
    setMediaProvider({ platform: 'unsupported', getNowPlaying: async () => null })
    await expect(getNowPlaying()).resolves.toBeNull()
  })
})

describe('controlMedia', () => {
  it('delegates to the provider', async () => {
    const control = vi.fn().mockResolvedValue(true)
    setMediaProvider({ platform: 'linux', getNowPlaying: vi.fn(), control })
    await expect(controlMedia('next', { source: 'lyra' })).resolves.toBe(true)
    expect(control).toHaveBeenCalledWith('next', 'lyra')
  })

  it('is false on platforms without transport control', async () => {
    setMediaProvider({ platform: 'darwin', getNowPlaying: vi.fn() })
    await expect(controlMedia('playPause')).resolves.toBe(false)
  })
})

describe('getArtwork', () => {
  it('loads the cover of the picked (or named) player', async () => {
    const getNow = vi.fn(async () => ({ playing: true, artworkUrl: 'file:///tmp/c.png' }))
    setMediaProvider({ platform: 'linux', getNowPlaying: getNow })
    mockLoadArtwork.mockResolvedValue('data:image/png;base64,QQ==')
    await expect(getArtwork({ source: 'lyra' })).resolves.toBe('data:image/png;base64,QQ==')
    expect(getNow).toHaveBeenCalledWith('lyra')
    expect(mockLoadArtwork).toHaveBeenCalledWith('file:///tmp/c.png')
  })

  it('is null when the track has no cover', async () => {
    setMediaProvider({ platform: 'linux', getNowPlaying: vi.fn(async () => ({ playing: true })) })
    await expect(getArtwork()).resolves.toBeNull()
  })
})

describe('listPlayers', () => {
  it('returns every player the provider lists', async () => {
    const players = [
      { playing: false, source: 'spotify' },
      { playing: true, source: 'firefox.instance_1' },
    ]
    setMediaProvider({
      platform: 'linux',
      getNowPlaying: vi.fn(),
      listPlayers: vi.fn(async () => players),
    })
    await expect(listPlayers()).resolves.toEqual(players)
  })

  it('falls back to the single now-playing track', async () => {
    setMediaProvider({
      platform: 'darwin',
      getNowPlaying: vi.fn(async () => ({ playing: true, title: 'A' })),
    })
    await expect(listPlayers()).resolves.toEqual([{ playing: true, title: 'A' }])
    setMediaProvider({ platform: 'darwin', getNowPlaying: vi.fn(async () => null) })
    await expect(listPlayers()).resolves.toEqual([])
  })
})
