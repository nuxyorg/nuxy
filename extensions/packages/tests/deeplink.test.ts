// cspell:ignore libc
import { describe, it, expect } from 'vitest'
import { deeplinkQuery } from '../utils/deeplink.ts'

describe('deeplinkQuery', () => {
  it('reads search?q=…', () => {
    expect(deeplinkQuery('search?q=libgweather-4+geoclue')).toBe('libgweather-4 geoclue')
    expect(deeplinkQuery('search?q=a%20b')).toBe('a b')
  })

  it('reads a plain or install/ path as a package list (comma-separated query)', () => {
    expect(deeplinkQuery('evolution-data-server%20python-gobject')).toBe(
      'evolution-data-server, python-gobject'
    )
    expect(deeplinkQuery('install/tesseract%20tesseract-data-tur')).toBe(
      'tesseract, tesseract-data-tur'
    )
    expect(deeplinkQuery('install/ffmpeg')).toBe('ffmpeg')
    // "+" is literal in a URL path and valid in package names.
    expect(deeplinkQuery('install/libc++')).toBe('libc++')
  })

  it('keeps search/ paths as free text', () => {
    expect(deeplinkQuery('search/ffmpeg')).toBe('ffmpeg')
    expect(deeplinkQuery('search/web%20browser')).toBe('web browser')
  })

  it('accepts ?q= on any path and a bare ?q=', () => {
    expect(deeplinkQuery('?q=foo')).toBe('foo')
    expect(deeplinkQuery('anything?q=bar')).toBe('bar')
  })

  it('returns null for empty input and survives malformed escapes', () => {
    expect(deeplinkQuery('')).toBeNull()
    expect(deeplinkQuery('search')).toBeNull()
    expect(deeplinkQuery('100%zz')).toBe('100%zz')
  })
})
