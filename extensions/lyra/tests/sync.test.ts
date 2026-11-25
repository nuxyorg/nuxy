import { describe, it, expect } from 'vitest'
import { lineIndexAt, positionAt, trackKey } from '../utils/sync.ts'
import type { LyricLine } from '../types.ts'

const line = (start: number, end: number, text = 'x'): LyricLine => ({
  start,
  end,
  text,
  words: [],
  timing: 'estimated',
})

describe('lineIndexAt', () => {
  const lines = [line(1000, 2000), line(2000, 5000), line(5000, 9000)]
  it('finds the last line that has started', () => {
    expect(lineIndexAt(lines, 0)).toBe(-1)
    expect(lineIndexAt(lines, 1000)).toBe(0)
    expect(lineIndexAt(lines, 4999)).toBe(1)
    expect(lineIndexAt(lines, 60_000)).toBe(2)
    expect(lineIndexAt([], 10)).toBe(-1)
  })
})

describe('positionAt', () => {
  it('extrapolates while playing and freezes while paused', () => {
    expect(positionAt({ playing: true, positionMs: 1000, capturedAt: 50 }, 550)).toBe(1500)
    expect(positionAt({ playing: false, positionMs: 1000, capturedAt: 50 }, 550)).toBe(1000)
    expect(positionAt({ playing: true }, 550)).toBeNull()
  })

  it('never runs past the track length', () => {
    expect(
      positionAt({ playing: true, positionMs: 1000, capturedAt: 0, durationMs: 1200 }, 5000)
    ).toBe(1200)
  })
})

describe('trackKey', () => {
  it('combines player, track id, title and artist (some players reuse one track id)', () => {
    expect(trackKey({ playing: true, source: 'lyra', trackId: '/t/1', title: 'A' })).toBe(
      'lyra|/t/1|A|'
    )
    expect(trackKey({ playing: true, source: 'lyra', title: 'A', artist: 'B' })).toBe('lyra||A|B')
    expect(trackKey({ playing: true })).toBeNull()
  })
})
