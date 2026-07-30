import { describe, it, expect } from 'vitest'
import { parseRecents, touchRecent, MAX_RECENTS } from '../utils/recents.ts'
import type { MetaResult } from '../types.ts'

const MOVIE: MetaResult = {
  id: 'tt1',
  type: 'movie',
  name: 'A',
  year: '2020',
  poster: '',
}
const SERIES: MetaResult = {
  id: 'tt2',
  type: 'series',
  name: 'B',
  year: '2021',
  poster: '',
}

describe('parseRecents', () => {
  it('returns an empty list for invalid input', () => {
    expect(parseRecents(null)).toEqual([])
  })
})

describe('touchRecent', () => {
  it('moves the meta to the front and deduplicates', () => {
    expect(touchRecent([MOVIE, SERIES], MOVIE)).toEqual([MOVIE, SERIES])
    expect(touchRecent([MOVIE, SERIES], SERIES)).toEqual([SERIES, MOVIE])
  })

  it('caps the list at MAX_RECENTS', () => {
    const list = Array.from({ length: MAX_RECENTS }, (_, i) => ({
      id: `tt${i}`,
      type: 'movie' as const,
      name: `Title ${i}`,
      year: '',
      poster: '',
    }))
    const next = touchRecent(list, SERIES)
    expect(next).toHaveLength(MAX_RECENTS)
    expect(next[0]).toEqual(SERIES)
  })
})
