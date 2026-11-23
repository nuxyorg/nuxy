// cspell:words wörld
import { describe, it, expect } from 'vitest'
import { urlKind } from '../utils/kinds/url.ts'
import { find, ids, value } from './helpers.ts'

const FULL = 'https://ada:secret@example.com:8443/a%20b/c?q=nuxy%20launcher&page=2#top'

describe('url kind', () => {
  it('scores full URLs 0.95, escapes 0.85, query strings 0.7', () => {
    expect(urlKind.detect(FULL)).toBe(0.95)
    expect(urlKind.detect('hello%20world')).toBe(0.85)
    expect(urlKind.detect('a=1&b=2')).toBe(0.7)
    expect(urlKind.detect('?a=1&b=2')).toBe(0.7)
    expect(urlKind.detect('hello world')).toBe(0)
    expect(urlKind.detect('100%')).toBe(0)
    expect(urlKind.detect('a=1')).toBe(0)
  })

  it('splits a full URL into parts and decoded parameters', async () => {
    expect(ids(urlKind, FULL)).toEqual([
      'decode',
      'encode',
      'scheme',
      'user',
      'host',
      'port',
      'path',
      'fragment',
      'param:q',
      'param:page',
    ])
    expect(await value(urlKind, FULL, 'scheme')).toBe('https')
    expect(await value(urlKind, FULL, 'user')).toBe('ada')
    expect(await value(urlKind, FULL, 'host')).toBe('example.com')
    expect(await value(urlKind, FULL, 'port')).toBe('8443')
    expect(await value(urlKind, FULL, 'path')).toBe('/a b/c')
    expect(await value(urlKind, FULL, 'fragment')).toBe('top')
    expect(await value(urlKind, FULL, 'param:q')).toBe('nuxy launcher')
    expect(find(urlKind, FULL, 'param:q').label).toBe('Parameter q')
  })

  it('never shows the password of a URL as a part', () => {
    expect(ids(urlKind, FULL)).not.toContain('password')
  })

  it('decodes and encodes', async () => {
    expect(await value(urlKind, 'hello%20w%C3%B6rld%21', 'decode')).toBe('hello wörld!')
    expect(await value(urlKind, 'a b&c', 'encode')).toBe('a%20b%26c')
    expect(await value(urlKind, FULL, 'decode')).toBe(
      'https://ada:secret@example.com:8443/a b/c?q=nuxy launcher&page=2#top'
    )
  })

  it('decodes "+" as a space in query strings', async () => {
    expect(await value(urlKind, 'q=nuxy+launcher&x=%2B', 'param:q')).toBe('nuxy launcher')
    expect(await value(urlKind, 'q=nuxy+launcher&x=%2B', 'param:x')).toBe('+')
  })

  it('decode reverses to Text → URL-encode', () => {
    expect(find(urlKind, 'a%20b', 'decode').reverse).toBe('text:urlEncode')
  })

  it('a malformed escape decodes to an error row', async () => {
    const c = find(urlKind, 'bad%E0%A4%A', 'decode')
    expect(c.tone).toBe('error')
    await expect(Promise.resolve(c.run())).resolves.toMatch(/URI/)
  })
})
