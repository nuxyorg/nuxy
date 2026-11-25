import { describe, it, expect } from 'vitest'
import {
  buildQbittorrentAddDeeplink,
  normalizeTorrentTarget,
  resolveTorrentTargetArgv,
} from './torrent-deeplink.mjs'

describe('normalizeTorrentTarget (launcher mirror)', () => {
  it('canonicalizes magnet:// forms', () => {
    expect(normalizeTorrentTarget('magnet://?xt=urn:btih:abc&dn=T')).toBe(
      'magnet:?xt=urn:btih:abc&dn=T'
    )
    expect(normalizeTorrentTarget('magnet://xt=urn:btih:abc')).toBe('magnet:?xt=urn:btih:abc')
  })
})

describe('resolveTorrentTargetArgv', () => {
  it('returns argv[2] when it is the only target', () => {
    expect(resolveTorrentTargetArgv(['node', 'script.mjs', 'magnet:?xt=urn:btih:abc'])).toBe(
      'magnet:?xt=urn:btih:abc'
    )
  })

  it('rejoins a magnet that a shell split on &', () => {
    expect(
      resolveTorrentTargetArgv([
        'node',
        'script.mjs',
        'magnet:?xt=urn:btih:abc',
        'dn=Test',
        'tr=udp://tracker.example/announce',
      ])
    ).toBe('magnet:?xt=urn:btih:abc&dn=Test&tr=udp://tracker.example/announce')
  })

  it('rejoins a magnet:// that a shell split on &', () => {
    expect(
      resolveTorrentTargetArgv(['node', 'script.mjs', 'magnet://?xt=urn:btih:abc', 'dn=Test'])
    ).toBe('magnet://?xt=urn:btih:abc&dn=Test')
  })

  it('does not join unrelated trailing args', () => {
    expect(
      resolveTorrentTargetArgv(['node', 'script.mjs', 'magnet:?xt=urn:btih:abc', '--verbose'])
    ).toBe('magnet:?xt=urn:btih:abc')
  })

  it('returns undefined when there is no target arg', () => {
    expect(resolveTorrentTargetArgv(['node', 'script.mjs'])).toBeUndefined()
  })
})

describe('buildQbittorrentAddDeeplink with magnet://', () => {
  it('encodes the canonical magnet:? form', () => {
    expect(buildQbittorrentAddDeeplink('magnet://?xt=urn:btih:abc&dn=T')).toBe(
      `nuxy://qbittorrent/add?url=${encodeURIComponent('magnet:?xt=urn:btih:abc&dn=T')}`
    )
  })
})
