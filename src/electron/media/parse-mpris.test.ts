import { describe, expect, it } from 'vitest'
import {
  isMediaSource,
  mprisBusNameToSource,
  mprisMethodFor,
  parseMprisPlayer,
  pickBestMprisEntry,
  pickBestMprisPlayer,
} from './parse-mpris.js'

describe('mprisBusNameToSource', () => {
  it('strips the MPRIS prefix', () => {
    expect(mprisBusNameToSource('org.mpris.MediaPlayer2.spotify')).toBe('spotify')
  })

  it('returns the input unchanged when prefix is missing', () => {
    expect(mprisBusNameToSource('com.example.custom')).toBe('com.example.custom')
  })

  it('handles empty string', () => {
    expect(mprisBusNameToSource('')).toBe('')
  })

  it('handles bus name that IS only the prefix', () => {
    expect(mprisBusNameToSource('org.mpris.MediaPlayer2.')).toBe('')
  })
})

describe('parseMprisPlayer', () => {
  it('maps playing metadata to NowPlaying', () => {
    const result = parseMprisPlayer(
      'org.mpris.MediaPlayer2.spotify',
      {
        'xesam:title': { value: 'Track' },
        'xesam:artist': { value: ['Artist A'] },
        'xesam:album': { value: 'Album' },
        'mpris:artUrl': { value: 'https://example.com/cover.jpg' },
      },
      { value: 'Playing' }
    )

    expect(result).toEqual({
      title: 'Track',
      artist: 'Artist A',
      album: 'Album',
      playing: true,
      source: 'spotify',
      artworkUrl: 'https://example.com/cover.jpg',
    })
  })

  it('returns null for Stopped status with no metadata', () => {
    expect(parseMprisPlayer('org.mpris.MediaPlayer2.vlc', {}, { value: 'Stopped' })).toBeNull()
  })

  it('returns null for empty metadata and Stopped status', () => {
    expect(parseMprisPlayer('org.mpris.MediaPlayer2.vlc', {}, 'Stopped')).toBeNull()
  })

  it('marks Paused status as not playing', () => {
    const result = parseMprisPlayer(
      'org.mpris.MediaPlayer2.vlc',
      { 'xesam:title': { value: 'Paused Track' } },
      { value: 'Paused' }
    )
    expect(result).not.toBeNull()
    expect(result!.playing).toBe(false)
    expect(result!.title).toBe('Paused Track')
  })

  it('unwraps raw (non-variant) string metadata', () => {
    const result = parseMprisPlayer(
      'org.mpris.MediaPlayer2.mpv',
      { 'xesam:title': 'Raw Title', 'xesam:artist': 'Raw Artist' },
      'Playing'
    )
    expect(result!.title).toBe('Raw Title')
    expect(result!.artist).toBe('Raw Artist')
  })

  it('extracts artist from array', () => {
    const result = parseMprisPlayer(
      'org.mpris.MediaPlayer2.banshee',
      { 'xesam:artist': ['First', 'Second'] },
      'Playing'
    )
    expect(result!.artist).toBe('First')
  })

  it('falls back to mpris:trackid when xesam:title is missing', () => {
    const result = parseMprisPlayer(
      'org.mpris.MediaPlayer2.foo',
      { 'mpris:trackid': { value: '/track/123' } },
      'Playing'
    )
    expect(result!.title).toBe('/track/123')
  })

  it('returns null when Stopped with only whitespace title', () => {
    const result = parseMprisPlayer(
      'org.mpris.MediaPlayer2.foo',
      { 'xesam:title': { value: '   ' } },
      'Stopped'
    )
    expect(result).toBeNull()
  })

  it('returns non-null with undefined fields when Playing but metadata is null', () => {
    // null metadata → no title/artist; Playing status alone keeps the result non-null
    const result = parseMprisPlayer('org.mpris.MediaPlayer2.foo', null, 'Playing')
    expect(result).not.toBeNull()
    expect(result!.playing).toBe(true)
    expect(result!.title).toBeUndefined()
  })

  it('artworkUrl is undefined when mpris:artUrl is missing', () => {
    const result = parseMprisPlayer(
      'org.mpris.MediaPlayer2.foo',
      { 'xesam:title': { value: 'Song' } },
      'Playing'
    )
    expect(result!.artworkUrl).toBeUndefined()
  })
})

describe('pickBestMprisPlayer', () => {
  it('returns null when all entries have null nowPlaying', () => {
    expect(
      pickBestMprisPlayer([
        { busName: 'a', nowPlaying: null },
        { busName: 'b', nowPlaying: null },
      ])
    ).toBeNull()
  })

  it('returns null for empty list', () => {
    expect(pickBestMprisPlayer([])).toBeNull()
  })

  it('prefers a playing player over paused', () => {
    const picked = pickBestMprisPlayer([
      { busName: 'a', nowPlaying: { title: 'Paused', playing: false, source: 'firefox' } },
      { busName: 'b', nowPlaying: { title: 'Live', playing: true, source: 'spotify' } },
    ])
    expect(picked?.source).toBe('spotify')
    expect(picked?.playing).toBe(true)
  })

  it('returns the paused player when no playing player exists', () => {
    const picked = pickBestMprisPlayer([
      { busName: 'a', nowPlaying: { title: 'Paused', playing: false, source: 'vlc' } },
    ])
    expect(picked?.source).toBe('vlc')
    expect(picked?.playing).toBe(false)
  })

  it('returns first entry when only one player has data', () => {
    const picked = pickBestMprisPlayer([
      { busName: 'a', nowPlaying: null },
      { busName: 'b', nowPlaying: { title: 'T', playing: false, source: 'mpv' } },
    ])
    expect(picked?.source).toBe('mpv')
  })
})

describe('parseMprisPlayer — timing, track id and lyrics', () => {
  it('reads length (µs, bigint or number), position and the track id', () => {
    const result = parseMprisPlayer(
      'org.mpris.MediaPlayer2.lyra',
      {
        'xesam:title': { value: 'Song' },
        'mpris:length': { value: 215_000_000n },
        'mpris:trackid': { value: '/org/lyra/track/7' },
      },
      { value: 'Playing' },
      { value: 12_345_678n },
      1_000
    )
    expect(result).toMatchObject({
      title: 'Song',
      trackId: '/org/lyra/track/7',
      durationMs: 215_000,
      positionMs: 12_346,
      capturedAt: 1_000,
      source: 'lyra',
    })
    const plain = parseMprisPlayer(
      'org.mpris.MediaPlayer2.x',
      { 'xesam:title': 'A', 'mpris:length': 2_000_000 },
      'Paused',
      500_000,
      7
    )
    expect(plain).toMatchObject({ durationMs: 2000, positionMs: 500, capturedAt: 7 })
  })

  it('omits timing it cannot read', () => {
    const result = parseMprisPlayer(
      'org.mpris.MediaPlayer2.x',
      { 'xesam:title': 'A', 'mpris:length': 'nope' },
      'Playing',
      undefined
    )
    expect(result).not.toHaveProperty('positionMs')
    expect(result).not.toHaveProperty('durationMs')
    expect(result).not.toHaveProperty('capturedAt')
  })

  it('passes lyrics from xesam:asText', () => {
    const result = parseMprisPlayer(
      'org.mpris.MediaPlayer2.x',
      { 'xesam:title': 'A', 'xesam:asText': { value: '[00:01.00]Hello' } },
      'Playing'
    )
    expect(result?.lyrics).toBe('[00:01.00]Hello')
  })
})

describe('pickBestMprisEntry', () => {
  it('returns the chosen bus name with the track', () => {
    const entries = [
      { busName: 'org.mpris.MediaPlayer2.a', nowPlaying: { playing: false, title: 'A' } },
      { busName: 'org.mpris.MediaPlayer2.b', nowPlaying: { playing: true, title: 'B' } },
    ]
    expect(pickBestMprisEntry(entries)?.busName).toBe('org.mpris.MediaPlayer2.b')
    expect(pickBestMprisEntry([])).toBeNull()
  })
})

describe('mprisMethodFor / isMediaSource', () => {
  it('maps commands to MPRIS Player methods', () => {
    expect(mprisMethodFor('play')).toBe('Play')
    expect(mprisMethodFor('pause')).toBe('Pause')
    expect(mprisMethodFor('playPause')).toBe('PlayPause')
    expect(mprisMethodFor('next')).toBe('Next')
    expect(mprisMethodFor('previous')).toBe('Previous')
    expect(mprisMethodFor('stop' as never)).toBeNull()
  })

  it('accepts bus-name suffixes only', () => {
    expect(isMediaSource('spotify')).toBe(true)
    expect(isMediaSource('firefox.instance_1_101')).toBe(true)
    expect(isMediaSource('')).toBe(false)
    expect(isMediaSource('a b')).toBe(false)
    expect(isMediaSource('../x')).toBe(false)
    expect(isMediaSource(3)).toBe(false)
  })
})
