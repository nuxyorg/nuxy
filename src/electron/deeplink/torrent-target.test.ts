import { describe, it, expect } from 'vitest'
import { buildQbittorrentAddDeeplink, normalizeTorrentTarget } from './torrent-target.js'

describe('normalizeTorrentTarget', () => {
  it('keeps magnet links as-is (trimmed)', () => {
    expect(normalizeTorrentTarget('  magnet:?xt=urn:btih:abc  ')).toBe('magnet:?xt=urn:btih:abc')
  })

  it('canonicalizes magnet://? and magnet:// forms browsers emit', () => {
    expect(normalizeTorrentTarget('magnet://?xt=urn:btih:abc&dn=Test')).toBe(
      'magnet:?xt=urn:btih:abc&dn=Test'
    )
    expect(normalizeTorrentTarget('magnet://xt=urn:btih:abc')).toBe('magnet:?xt=urn:btih:abc')
    expect(normalizeTorrentTarget('MAGNET://?xt=urn:btih:abc')).toBe('magnet:?xt=urn:btih:abc')
  })

  it('rejects bare magnet: / magnet:// with no query', () => {
    expect(normalizeTorrentTarget('magnet:')).toBeNull()
    expect(normalizeTorrentTarget('magnet://')).toBeNull()
    expect(normalizeTorrentTarget('magnet:?')).toBeNull()
  })

  it('keeps http(s) .torrent URLs', () => {
    expect(normalizeTorrentTarget('https://example.com/a.torrent')).toBe(
      'https://example.com/a.torrent'
    )
  })

  it('converts a bare .torrent path to a file:// URL', () => {
    expect(normalizeTorrentTarget('/tmp/foo.torrent')).toBe('file:///tmp/foo.torrent')
  })

  it('percent-encodes a .torrent path with spaces or other special characters', () => {
    expect(normalizeTorrentTarget('/home/u/My Torrents/a b#1.torrent')).toBe(
      'file:///home/u/My%20Torrents/a%20b%231.torrent'
    )
  })

  it('passes through file:// .torrent URLs', () => {
    expect(normalizeTorrentTarget('file:///tmp/foo.torrent')).toBe('file:///tmp/foo.torrent')
  })

  it('returns null for unrelated input', () => {
    expect(normalizeTorrentTarget('https://example.com/page')).toBeNull()
    expect(normalizeTorrentTarget('/tmp/readme.txt')).toBeNull()
    expect(normalizeTorrentTarget('')).toBeNull()
  })
})

describe('buildQbittorrentAddDeeplink', () => {
  it('percent-encodes the magnet so ? and & stay inside url=', () => {
    const magnet = 'magnet:?xt=urn:btih:abc&dn=Test'
    expect(buildQbittorrentAddDeeplink(magnet)).toBe(
      `nuxy://qbittorrent/add?url=${encodeURIComponent(magnet)}`
    )
  })

  it('returns null for unsupported targets', () => {
    expect(buildQbittorrentAddDeeplink('not-a-torrent')).toBeNull()
  })
})
