import { describe, it, expect } from 'vitest'
import { parseDirectMetaId } from '../utils/imdb-id.ts'

describe('parseDirectMetaId', () => {
  it('accepts imdb ids', () => {
    expect(parseDirectMetaId('tt1375666')).toBe('tt1375666')
    expect(parseDirectMetaId(' TT0944947 ')).toBe('tt0944947')
  })

  it('accepts kitsu ids', () => {
    expect(parseDirectMetaId('kitsu:12345')).toBe('kitsu:12345')
  })

  it('rejects regular search text', () => {
    expect(parseDirectMetaId('breaking bad')).toBeNull()
    expect(parseDirectMetaId('tt123')).toBeNull()
  })
})
