import { describe, it, expect } from 'vitest'
import { summarizeTorrentLink } from '../utils/summarize-torrent-link.ts'

describe('summarizeTorrentLink', () => {
  it('uses the decoded dn= name and a short info hash for magnets', () => {
    const url =
      'magnet:?xt=urn:btih:D8D0D6582D522733BBB66FFB052322B6AF3914E3&dn=Phantom+Blade+Zero%3A+Deluxe'
    expect(summarizeTorrentLink(url)).toEqual({
      title: 'Phantom Blade Zero: Deluxe',
      detail: 'D8D0D658…914E3',
    })
  })

  it('falls back to a short hash when dn= is missing', () => {
    expect(summarizeTorrentLink('magnet:?xt=urn:btih:abc123def456')).toEqual({
      title: 'abc123def456',
      detail: 'abc123def456',
    })
  })

  it('accepts magnet:// forms', () => {
    expect(summarizeTorrentLink('magnet://?xt=urn:btih:abcdef0123456789&dn=Test')).toEqual({
      title: 'Test',
      detail: 'abcdef01…56789',
    })
  })

  it('uses the .torrent file name for http(s) URLs', () => {
    expect(summarizeTorrentLink('https://nyaa.si/download/12345.torrent')).toEqual({
      title: '12345.torrent',
      detail: 'nyaa.si',
    })
  })

  it('truncates a long raw value that is not a known link shape', () => {
    const long = 'x'.repeat(80)
    expect(summarizeTorrentLink(long)).toEqual({
      title: `${'x'.repeat(48)}…`,
      detail: '',
    })
  })
})
