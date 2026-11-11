/* cspell:ignore prefs unhides */
import { describe, it, expect } from 'vitest'
import {
  togglePinned,
  movePinned,
  toggleHidden,
  sanitizeHomePrefs,
  type HomePrefs,
} from '../utils/home-prefs.ts'

const prefs = (pinned: string[] = [], hidden: string[] = []): HomePrefs => ({ pinned, hidden })

describe('togglePinned', () => {
  it('appends an unpinned tool to the end', () => {
    expect(togglePinned(prefs(['a']), 'b').pinned).toEqual(['a', 'b'])
  })

  it('removes a pinned tool', () => {
    expect(togglePinned(prefs(['a', 'b']), 'a').pinned).toEqual(['b'])
  })

  it('unhides a hidden tool when pinning it', () => {
    expect(togglePinned(prefs([], ['b']), 'b')).toEqual({ pinned: ['b'], hidden: [] })
  })

  it('does not mutate the input', () => {
    const p = prefs(['a'])
    togglePinned(p, 'b')
    expect(p.pinned).toEqual(['a'])
  })
})

describe('movePinned', () => {
  it('moves a pinned tool up and down', () => {
    expect(movePinned(prefs(['a', 'b', 'c']), 'c', -1).pinned).toEqual(['a', 'c', 'b'])
    expect(movePinned(prefs(['a', 'b', 'c']), 'a', 1).pinned).toEqual(['b', 'a', 'c'])
  })

  it('is a no-op at the edges or for unpinned ids', () => {
    expect(movePinned(prefs(['a', 'b']), 'a', -1).pinned).toEqual(['a', 'b'])
    expect(movePinned(prefs(['a', 'b']), 'b', 1).pinned).toEqual(['a', 'b'])
    expect(movePinned(prefs(['a', 'b']), 'z', 1).pinned).toEqual(['a', 'b'])
  })
})

describe('toggleHidden', () => {
  it('hides a tool and unpins it', () => {
    expect(toggleHidden(prefs(['a', 'b']), 'a')).toEqual({ pinned: ['b'], hidden: ['a'] })
  })

  it('unhides a hidden tool', () => {
    expect(toggleHidden(prefs([], ['a', 'b']), 'a').hidden).toEqual(['b'])
  })
})

describe('sanitizeHomePrefs', () => {
  it('keeps unique string ids only', () => {
    expect(sanitizeHomePrefs({ pinned: ['a', 'a', 3, 'b'], hidden: 'x' })).toEqual({
      pinned: ['a', 'b'],
      hidden: [],
    })
  })

  it('returns empty lists for garbage', () => {
    expect(sanitizeHomePrefs(null)).toEqual({ pinned: [], hidden: [] })
    expect(sanitizeHomePrefs([1, 2])).toEqual({ pinned: [], hidden: [] })
  })
})
