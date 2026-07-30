import { describe, it, expect } from 'vitest'
import type { StreamResult } from '../types.ts'
import {
  parseStreamMeta,
  filterStreams,
  sortStreams,
  applyStreamFilters,
} from '../utils/stream-sort-filter.ts'

const TORRENT: StreamResult = {
  id: 'a',
  kind: 'torrent',
  name: 'Comet 1080p',
  description: '👤 42 seeders · 2.5 GB',
  magnet: 'magnet:?xt=urn:btih:a',
}
const TORRENT_720: StreamResult = {
  id: 'b',
  kind: 'torrent',
  name: 'Torrentio 720p',
  description: '👤 5 seeders · 850 MB',
  magnet: 'magnet:?xt=urn:btih:b',
}
const DEBRID: StreamResult = {
  id: 'c',
  kind: 'debrid',
  name: '[RD+] 2160p',
  description: 'file.mkv',
  url: 'https://x/1',
}

describe('parseStreamMeta', () => {
  it('extracts quality, seeders, and size from torrent descriptions', () => {
    expect(parseStreamMeta(TORRENT.name, TORRENT.description)).toEqual({
      quality: 1080,
      seeders: 42,
      sizeBytes: 2.5 * 1024 ** 3,
    })
  })
})

describe('filterStreams', () => {
  it('filters by kind and quality', () => {
    const streams = [TORRENT, TORRENT_720, DEBRID]
    expect(filterStreams(streams, 'torrent', 'all')).toEqual([TORRENT, TORRENT_720])
    expect(filterStreams(streams, 'all', '1080p')).toEqual([TORRENT])
    expect(filterStreams(streams, 'debrid', '2160p')).toEqual([DEBRID])
  })
})

describe('sortStreams', () => {
  it('sorts by seeders descending', () => {
    expect(sortStreams([TORRENT_720, TORRENT], 'seeders')).toEqual([TORRENT, TORRENT_720])
  })

  it('sorts by quality descending', () => {
    expect(sortStreams([TORRENT_720, DEBRID, TORRENT], 'quality')).toEqual([
      DEBRID,
      TORRENT,
      TORRENT_720,
    ])
  })
})

describe('applyStreamFilters', () => {
  it('applies filter then sort', () => {
    expect(applyStreamFilters([TORRENT_720, TORRENT, DEBRID], 'torrent', 'all', 'seeders')).toEqual(
      [TORRENT, TORRENT_720]
    )
  })
})
