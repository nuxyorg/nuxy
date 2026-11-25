import { describe, it, expect } from 'vitest'
import { parseAddDeeplink, parseAddDeeplinkItems } from '../utils/parse-deeplink.ts'

describe('parseAddDeeplink', () => {
  it('parses a url query param from the "add" path', () => {
    const result = parseAddDeeplink('add?url=https%3A%2F%2Fexample.com%2Ffile.iso')
    expect(result).toEqual({ url: 'https://example.com/file.iso', fileName: undefined })
  })

  it('parses an optional fileName query param', () => {
    const result = parseAddDeeplink('add?url=https://example.com/file.iso&fileName=custom.iso')
    expect(result).toEqual({ url: 'https://example.com/file.iso', fileName: 'custom.iso' })
  })

  it('returns null for a path that is not "add"', () => {
    expect(parseAddDeeplink('remove?id=1')).toBeNull()
  })

  it('returns null when "add" has no url param', () => {
    expect(parseAddDeeplink('add')).toBeNull()
    expect(parseAddDeeplink('add?fileName=only.iso')).toBeNull()
  })

  it('returns null for an empty path', () => {
    expect(parseAddDeeplink('')).toBeNull()
  })
})

describe('parseAddDeeplinkItems', () => {
  it('wraps the single url form in a one-item list', () => {
    expect(parseAddDeeplinkItems('add?url=https://example.com/a.iso&fileName=a.iso')).toEqual([
      { url: 'https://example.com/a.iso', fileName: 'a.iso' },
    ])
  })

  it('parses newline-separated urls with aligned fileNames (batch form)', () => {
    const urls = encodeURIComponent('https://x.test/1.torrent\nhttps://x.test/2.torrent')
    const names = encodeURIComponent('1.torrent\n2.torrent')
    expect(parseAddDeeplinkItems(`add?urls=${urls}&fileNames=${names}`)).toEqual([
      { url: 'https://x.test/1.torrent', fileName: '1.torrent' },
      { url: 'https://x.test/2.torrent', fileName: '2.torrent' },
    ])
  })

  it('leaves fileName unset when fileNames is missing or shorter, and skips blank lines', () => {
    const urls = encodeURIComponent('https://x.test/1\n\nhttps://x.test/2')
    expect(parseAddDeeplinkItems(`add?urls=${urls}&fileNames=one`)).toEqual([
      { url: 'https://x.test/1', fileName: 'one' },
      { url: 'https://x.test/2', fileName: undefined },
    ])
  })

  it('returns null for other paths or an empty batch', () => {
    expect(parseAddDeeplinkItems('remove?id=1')).toBeNull()
    expect(parseAddDeeplinkItems('add?urls=')).toBeNull()
    expect(parseAddDeeplinkItems('add')).toBeNull()
  })
})
