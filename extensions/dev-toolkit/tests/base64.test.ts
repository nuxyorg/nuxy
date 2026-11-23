// cspell:words AAAANS DBBQAAAAI Fdvcmxk héllo IAAAAAAAA JVBE
import { describe, it, expect } from 'vitest'
import { base64Kind, decodeBase64, encodeBase64 } from '../utils/kinds/base64.ts'
import { find, ids, value } from './helpers.ts'

describe('base64 helpers', () => {
  it('round-trips UTF-8, standard and URL alphabets', () => {
    expect(encodeBase64('😀 héllo')).toBe(Buffer.from('😀 héllo').toString('base64'))
    expect(encodeBase64('😀 héllo', true)).toBe(Buffer.from('😀 héllo').toString('base64url'))
    expect(new TextDecoder().decode(decodeBase64('8J+YgA==')!)).toBe('😀')
    expect(new TextDecoder().decode(decodeBase64('8J-YgA')!)).toBe('😀')
  })

  it('rejects invalid input', () => {
    expect(decodeBase64('abc!')).toBeNull()
    expect(decodeBase64('a')).toBeNull()
    expect(decodeBase64('ab=c')).toBeNull()
  })
})

describe('base64 kind', () => {
  it('scores 0.6, 0.3 for short or ambiguous input, 0 for non-Base64', () => {
    expect(base64Kind.detect('aGVsbG8gd29ybGQ=')).toBe(0.6)
    expect(base64Kind.detect('SGVsbG8sIFdvcmxkIQ')).toBe(0.6)
    expect(base64Kind.detect('MTIz')).toBe(0.3)
    expect(base64Kind.detect('test')).toBe(0)
    expect(base64Kind.detect('1234')).toBe(0)
    expect(base64Kind.detect('hello world')).toBe(0)
    expect(base64Kind.detect('some_variable_name')).toBeLessThan(0.1)
  })

  it('decodes Base64URL without padding', async () => {
    expect(await value(base64Kind, 'SGVsbG8sIFdvcmxkIQ', 'decode')).toBe('Hello, World!')
    expect(await value(base64Kind, 'PDw_Pz4-', 'decode')).toBe('<<??>>')
  })

  it('decodes emoji', async () => {
    expect(await value(base64Kind, '8J+YgA==', 'decode')).toBe('😀')
  })

  it('decode reverses to Text → Base64', () => {
    expect(find(base64Kind, 'aGk=', 'decode').reverse).toBe('text:base64')
  })

  it('shows binary as hex with the file type', async () => {
    const png = 'iVBORw0KGgoAAAANSUhEUg=='
    expect(base64Kind.detect(png)).toBe(0.6)
    expect(ids(base64Kind, png)).toEqual(['fileType', 'hex'])
    expect(await value(base64Kind, png, 'fileType')).toBe('PNG image · 16 bytes')
    expect(await value(base64Kind, png, 'hex')).toBe(
      '89 50 4e 47 0d 0a 1a 0a 00 00 00 0d 49 48 44 52'
    )
    expect(await value(base64Kind, 'JVBERi0xLjQK', 'fileType')).toBe('PDF document · 9 bytes')
    expect(await value(base64Kind, 'H4sIAAAAAAAA', 'fileType')).toMatch(/^gzip/)
    expect(await value(base64Kind, 'UEsDBBQAAAAI', 'fileType')).toMatch(/^ZIP/)
  })
})
