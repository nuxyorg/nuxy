import { describe, it, expect } from 'vitest'
import { parseQuery, applyToken, hasToken, removeToken, isLocalQuery } from '../utils/query.ts'

describe('parseQuery', () => {
  it('splits filter tokens from free text', () => {
    expect(parseQuery('@aur @sort:size  media player')).toEqual({
      text: 'media player',
      sets: ['aur'],
      sort: 'size',
    })
  })

  it('reads key:value filters with quoted values', () => {
    expect(parseQuery('@category:"Audio Video" @repo:extra @group:gnome vlc')).toEqual({
      text: 'vlc',
      sets: [],
      category: 'Audio Video',
      repo: 'extra',
      group: 'gnome',
    })
  })

  it('accepts every set filter and ignores unknown @words as text', () => {
    expect(parseQuery('@installed @explicit @deps @aur @orphans @updates @nope').sets).toEqual([
      'installed',
      'explicit',
      'deps',
      'aur',
      'orphans',
      'updates',
    ])
    expect(parseQuery('@nope').text).toBe('@nope')
  })

  it('ignores invalid sort values and is case-insensitive for keys', () => {
    expect(parseQuery('@SORT:bogus x').sort).toBeUndefined()
    expect(parseQuery('@Sort:Name x').sort).toBe('name')
  })

  it('returns an empty query for blank input', () => {
    expect(parseQuery('   ')).toEqual({ text: '', sets: [] })
  })
})

describe('isLocalQuery', () => {
  it('is local when blank, when a set filter is present, or for group/category', () => {
    expect(isLocalQuery(parseQuery(''))).toBe(true)
    expect(isLocalQuery(parseQuery('@aur mpv'))).toBe(true)
    expect(isLocalQuery(parseQuery('@category:Development'))).toBe(true)
    expect(isLocalQuery(parseQuery('@group:gnome'))).toBe(true)
  })

  it('is remote for plain text, even with repo or sort filters', () => {
    expect(isLocalQuery(parseQuery('mpv'))).toBe(false)
    expect(isLocalQuery(parseQuery('@repo:extra @sort:name mpv'))).toBe(false)
  })
})

describe('applyToken / removeToken / hasToken', () => {
  it('toggles set tokens', () => {
    expect(applyToken('mpv', '@aur')).toBe('@aur mpv')
    expect(applyToken('@aur mpv', '@aur')).toBe('mpv')
    expect(hasToken('@aur mpv', '@aur')).toBe(true)
  })

  it('replaces an existing key:value token of the same key', () => {
    expect(applyToken('@sort:name mpv', '@sort:size')).toBe('@sort:size mpv')
    expect(applyToken('@sort:size mpv', '@sort:size')).toBe('mpv')
    expect(applyToken('vlc', '@category:"Audio Video"')).toBe('@category:"Audio Video" vlc')
    expect(hasToken('@category:"Audio Video" vlc', '@category:"Audio Video"')).toBe(true)
  })

  it('removeToken drops every filter token, keeping text', () => {
    expect(removeToken('@aur @sort:size @category:"A B" mpv', 'all')).toBe('mpv')
  })
})
