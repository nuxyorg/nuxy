import { describe, it, expect } from 'vitest'
import {
  isTorrentLink,
  isTorrentTarget,
  magnetInfoHash,
  magnetTrackers,
  splitTorrentTargets,
} from '../utils/torrent-link.ts'

describe('isTorrentLink', () => {
  it('returns false for empty or whitespace-only input', () => {
    expect(isTorrentLink('')).toBe(false)
    expect(isTorrentLink('   ')).toBe(false)
  })

  it('returns true for a magnet link', () => {
    expect(isTorrentLink('magnet:?xt=urn:btih:abc123&dn=Test')).toBe(true)
  })

  it('returns true for magnet:// forms browsers emit', () => {
    expect(isTorrentLink('magnet://?xt=urn:btih:abc123&dn=Test')).toBe(true)
    expect(isTorrentLink('magnet://xt=urn:btih:abc123')).toBe(true)
  })

  it('is case-insensitive for the magnet scheme', () => {
    expect(isTorrentLink('MAGNET:?xt=urn:btih:abc123')).toBe(true)
  })

  it('returns true for an http(s) URL ending in .torrent', () => {
    expect(isTorrentLink('https://example.com/file.torrent')).toBe(true)
    expect(isTorrentLink('http://example.com/file.torrent')).toBe(true)
  })

  it('returns true for a .torrent URL with a query string', () => {
    expect(isTorrentLink('https://example.com/file.torrent?token=abc')).toBe(true)
  })

  it('returns true for a .torrent URL with a hash fragment', () => {
    expect(isTorrentLink('https://example.com/file.torrent#section')).toBe(true)
  })

  it('returns false for a plain search query', () => {
    expect(isTorrentLink('ubuntu iso')).toBe(false)
  })

  it('returns false for a non-torrent URL', () => {
    expect(isTorrentLink('https://example.com/page.html')).toBe(false)
  })

  it('trims surrounding whitespace before checking', () => {
    expect(isTorrentLink('  magnet:?xt=urn:btih:abc123  ')).toBe(true)
  })

  it('is case-insensitive for the .torrent file extension', () => {
    expect(isTorrentLink('https://example.com/file.TORRENT')).toBe(true)
  })

  it('returns true for a .torrent URL with a port in the host', () => {
    expect(isTorrentLink('http://example.com:8080/file.torrent')).toBe(true)
  })

  it('returns false for a magnet link missing the required "?" separator', () => {
    expect(isTorrentLink('magnet:xt=urn:btih:abc123')).toBe(false)
  })

  it('returns false for a non-http(s) scheme', () => {
    expect(isTorrentLink('ftp://example.com/file.torrent')).toBe(false)
  })
})

describe('isTorrentTarget', () => {
  it('accepts a magnet link with a BitTorrent info hash', () => {
    expect(isTorrentTarget('magnet:?xt=urn:btih:abc123&dn=Test')).toBe(true)
    expect(isTorrentTarget('magnet:?dn=Test&xt=urn:btmh:1220abcd')).toBe(true)
  })

  it('accepts magnet:// forms with a BitTorrent info hash', () => {
    expect(isTorrentTarget('magnet://?xt=urn:btih:abc123&dn=Test')).toBe(true)
    expect(isTorrentTarget('magnet://xt=urn:btih:abc123')).toBe(true)
  })

  it('rejects a magnet link without a BitTorrent exact topic', () => {
    expect(isTorrentTarget('magnet:?dn=Test')).toBe(false)
    expect(isTorrentTarget('magnet:?xt=urn:sha1:abc')).toBe(false)
    expect(isTorrentTarget('magnet:?xt=urn:btih:')).toBe(false)
  })

  it('accepts an http(s) .torrent URL', () => {
    expect(isTorrentTarget('https://nyaa.si/download/1.torrent')).toBe(true)
  })

  it('accepts a local file:// .torrent URL', () => {
    expect(isTorrentTarget('file:///home/u/Downloads/a.torrent')).toBe(true)
  })

  it('rejects other file:// URLs', () => {
    expect(isTorrentTarget('file:///home/u/.ssh/id_rsa')).toBe(false)
  })

  it('rejects other schemes', () => {
    expect(isTorrentTarget('ftp://example.com/a.torrent')).toBe(false)
    expect(isTorrentTarget('javascript:alert(1)//.torrent')).toBe(false)
  })

  it('rejects any whitespace or control character inside the value', () => {
    expect(isTorrentTarget('magnet:?xt=urn:btih:abc\nmagnet:?xt=urn:btih:def')).toBe(false)
    expect(isTorrentTarget('https://a.test/x.torrent\r')).toBe(false)
    expect(isTorrentTarget('magnet:?xt=urn:btih:abc\u0000')).toBe(false)
  })
})

describe('splitTorrentTargets', () => {
  it('splits on line breaks and checks every line on its own', () => {
    expect(
      splitTorrentTargets(
        'magnet:?xt=urn:btih:aaa\r\nftp://bad.test/x\n\n  https://a.test/b.torrent  \nnot a link'
      )
    ).toEqual({
      valid: ['magnet:?xt=urn:btih:aaa', 'https://a.test/b.torrent'],
      invalid: ['ftp://bad.test/x', 'not a link'],
    })
  })

  it('drops duplicate lines', () => {
    expect(splitTorrentTargets('magnet:?xt=urn:btih:aaa\nmagnet:?xt=urn:btih:aaa').valid).toEqual([
      'magnet:?xt=urn:btih:aaa',
    ])
  })

  it('returns nothing for blank input', () => {
    expect(splitTorrentTargets(' \n ')).toEqual({ valid: [], invalid: [] })
  })
})

describe('magnetInfoHash', () => {
  it('returns the lowercase hex v1 info hash', () => {
    expect(
      magnetInfoHash('magnet:?xt=urn:btih:8CF2252D8CD7582724AB780B878DC971156253EE&dn=x')
    ).toBe('8cf2252d8cd7582724ab780b878dc971156253ee')
  })

  it('converts a base32 info hash to hex', () => {
    // base32 of 20 zero bytes is 32 × "A"
    expect(magnetInfoHash(`magnet:?xt=urn:btih:${'A'.repeat(32)}`)).toBe('0'.repeat(40))
  })

  it('returns null for non-magnets or a missing / malformed hash', () => {
    expect(magnetInfoHash('https://x.test/a.torrent')).toBeNull()
    expect(magnetInfoHash('magnet:?dn=x')).toBeNull()
    expect(magnetInfoHash('magnet:?xt=urn:btih:abc')).toBeNull()
  })
})

describe('magnetTrackers', () => {
  it('returns every decoded tr= value in order', () => {
    expect(
      magnetTrackers(
        'magnet:?xt=urn:btih:abc&tr=http%3A%2F%2Fa.test%2Fannounce&dn=x&tr=udp%3A%2F%2Fb.test%3A80'
      )
    ).toEqual(['http://a.test/announce', 'udp://b.test:80'])
  })

  it('returns [] without trackers or for non-magnets', () => {
    expect(magnetTrackers('magnet:?xt=urn:btih:abc')).toEqual([])
    expect(magnetTrackers('https://x.test/a.torrent')).toEqual([])
  })
})
