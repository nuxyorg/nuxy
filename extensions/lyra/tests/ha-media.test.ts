import { describe, it, expect } from 'vitest'
import {
  haEntityIdFromSource,
  haPlayerToNowPlaying,
  interpolatePosition,
  isHaSource,
} from '../utils/ha-media.ts'

describe('haPlayerToNowPlaying', () => {
  it('maps HA fields and marks ha: source', () => {
    const np = haPlayerToNowPlaying(
      {
        entityId: 'media_player.tv',
        name: 'TV',
        state: 'playing',
        title: 'Song',
        artist: 'Band',
        duration: 120,
        position: 12.5,
        positionUpdatedAt: '2026-12-01T12:00:00.000Z',
      },
      Date.parse('2026-12-01T12:00:00.000Z')
    )
    expect(np.source).toBe('ha:media_player.tv')
    expect(np.playing).toBe(true)
    expect(np.title).toBe('Song')
    expect(np.durationMs).toBe(120_000)
    expect(np.positionMs).toBe(12_500)
  })
})

describe('interpolatePosition', () => {
  it('advances while playing and clamps to duration', () => {
    const np = haPlayerToNowPlaying({
      entityId: 'media_player.tv',
      name: 'TV',
      state: 'playing',
      duration: 20,
      position: 10,
      positionUpdatedAt: '2026-12-01T12:00:00.000Z',
    })
    expect(interpolatePosition(np, Date.parse('2026-12-01T12:00:05.000Z'))).toBe(15_000)
    expect(interpolatePosition(np, Date.parse('2026-12-01T12:01:00.000Z'))).toBe(20_000)
  })
})

describe('ha source helpers', () => {
  it('detects and strips ha: prefix', () => {
    expect(isHaSource('ha:media_player.tv')).toBe(true)
    expect(isHaSource('spotify')).toBe(false)
    expect(haEntityIdFromSource('ha:media_player.tv')).toBe('media_player.tv')
  })
})
