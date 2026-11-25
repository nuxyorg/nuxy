import { describe, it, expect } from 'vitest'
import { cleanTitle, lrclibGetUrl, lrclibSearchUrl, pickLrclibResult } from '../utils/lrclib.ts'

describe('lrclib urls', () => {
  it('builds the exact-match url with seconds', () => {
    const url = new URL(
      lrclibGetUrl({ title: 'Song A', artist: 'Band', album: 'LP', durationMs: 215_400 })
    )
    expect(url.origin + url.pathname).toBe('https://lrclib.net/api/get')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      track_name: 'Song A',
      artist_name: 'Band',
      album_name: 'LP',
      duration: '215',
    })
  })

  it('omits what it does not know', () => {
    const url = new URL(lrclibGetUrl({ title: 'Song', artist: 'Band' }))
    expect([...url.searchParams.keys()]).toEqual(['track_name', 'artist_name'])
  })

  it('search uses the cleaned title', () => {
    const url = new URL(lrclibSearchUrl({ title: 'Song (Remastered 2011)', artist: 'Band' }))
    expect(url.pathname).toBe('/api/search')
    expect(url.searchParams.get('track_name')).toBe('Song')
  })
})

describe('cleanTitle', () => {
  it('drops remaster / feat / live suffixes', () => {
    expect(cleanTitle('Song - Remastered 2011')).toBe('Song')
    expect(cleanTitle('Song (feat. Someone)')).toBe('Song')
    expect(cleanTitle('Song [Official Video]')).toBe('Song')
    expect(cleanTitle('Plain')).toBe('Plain')
  })
})

describe('pickLrclibResult', () => {
  const r = (id: number, duration: number, synced: string | null, plain: string | null = null) => ({
    id,
    duration,
    syncedLyrics: synced,
    plainLyrics: plain,
  })

  it('prefers synced lyrics with the closest duration', () => {
    const results = [r(1, 200, '[00:01.00]a'), r(2, 214, '[00:01.00]b'), r(3, 215, null, 'c')]
    expect(pickLrclibResult(results, 215_000)).toEqual({ text: '[00:01.00]b', synced: true })
  })

  it('ignores synced results whose length is far off when it knows the length', () => {
    expect(pickLrclibResult([r(1, 100, '[00:01.00]a')], 215_000)).toBeNull()
  })

  it('falls back to plain lyrics', () => {
    expect(pickLrclibResult([r(1, 215, null, 'words')], 215_000)).toEqual({
      text: 'words',
      synced: false,
    })
  })

  it('accepts a single object (api/get) and junk', () => {
    expect(pickLrclibResult(r(1, 215, '[00:01.00]a'), undefined)).toEqual({
      text: '[00:01.00]a',
      synced: true,
    })
    expect(pickLrclibResult(null, 1)).toBeNull()
    expect(pickLrclibResult('nope', 1)).toBeNull()
    expect(pickLrclibResult([{ id: 'x' }], 1)).toBeNull()
  })
})
