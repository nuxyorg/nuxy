/**
 * `canonicalizeMagnet` exists three times: the Electron normalizer, this
 * launcher mirror (runs without the build graph) and the qBittorrent extension
 * (worker bundle, no access to src/). One table keeps them in step.
 */
import { describe, it, expect } from 'vitest'
import { canonicalizeMagnet as launcher } from './torrent-deeplink.mjs'
import { canonicalizeMagnet as electron } from '../../src/electron/deeplink/torrent-target.ts'
import { canonicalizeMagnet as qbittorrent } from '../../extensions/qbittorrent/utils/torrent-link.ts'

const CASES = [
  ['magnet:?xt=urn:btih:abc', 'magnet:?xt=urn:btih:abc'],
  ['  magnet:?xt=urn:btih:abc  ', 'magnet:?xt=urn:btih:abc'],
  ['magnet://?xt=urn:btih:abc&dn=T', 'magnet:?xt=urn:btih:abc&dn=T'],
  ['magnet://xt=urn:btih:abc', 'magnet:?xt=urn:btih:abc'],
  ['MAGNET://?xt=urn:btih:abc', 'magnet:?xt=urn:btih:abc'],
  ['magnet:xt=urn:btih:abc', null],
  ['magnet:', null],
  ['magnet://', null],
  ['magnet:?', null],
  ['', null],
  ['https://example.com/a.torrent', null],
]

describe.each([
  ['launcher', launcher],
  ['electron', electron],
  ['qbittorrent', qbittorrent],
])('canonicalizeMagnet (%s)', (_name, fn) => {
  it.each(CASES)('%j → %j', (input, expected) => {
    expect(fn(input)).toBe(expected)
  })
})
