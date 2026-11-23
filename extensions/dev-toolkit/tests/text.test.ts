// cspell:words guzel Güzel héllo
import { describe, it, expect } from 'vitest'
import { textKind, words } from '../utils/kinds/text.ts'
import { md5 } from '../utils/md5.ts'
import { find, ids, value } from './helpers.ts'

const utf8 = (s: string) => new TextEncoder().encode(s)

describe('md5 (RFC 1321 test suite)', () => {
  it.each([
    ['', 'd41d8cd98f00b204e9800998ecf8427e'],
    ['a', '0cc175b9c0f1b6a831c399e269772661'],
    ['abc', '900150983cd24fb0d6963f7d28e17f72'],
    ['message digest', 'f96b697d7cb7938d525a2f31aaf161d0'],
    ['abcdefghijklmnopqrstuvwxyz', 'c3fcd3d76192e4007dfb496cca67e13b'],
    [
      'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789',
      'd174ab98d277d9f5a5611c2c9f419d9f',
    ],
    [
      '12345678901234567890123456789012345678901234567890123456789012345678901234567890',
      '57edf4a22be3c955ac49da2e2107b67a',
    ],
  ])('md5(%j)', (input, hash) => {
    expect(md5(utf8(input))).toBe(hash)
  })
})

describe('SHA hashes (FIPS 180 vectors)', () => {
  it('abc', async () => {
    expect(await value(textKind, 'abc', 'sha1')).toBe('a9993e364706816aba3e25717850c26c9cd0d89d')
    expect(await value(textKind, 'abc', 'sha256')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    )
    expect(await value(textKind, 'abc', 'sha512')).toBe(
      'ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f'
    )
    expect(await value(textKind, 'abc', 'md5')).toBe('900150983cd24fb0d6963f7d28e17f72')
  })

  it('hashes are expensive (selected row only)', () => {
    for (const id of ['md5', 'sha1', 'sha256', 'sha512'])
      expect(find(textKind, 'abc', id).expensive).toBe(true)
  })
})

describe('text kind', () => {
  it('always scores 0.1', () => {
    expect(textKind.detect('anything')).toBe(0.1)
  })

  it('offers every text conversion', () => {
    expect(ids(textKind, 'Hello World')).toEqual([
      'base64',
      'base64url',
      'urlEncode',
      'html',
      'js',
      'json',
      'shell',
      'md5',
      'sha1',
      'sha256',
      'sha512',
      'camel',
      'snake',
      'kebab',
      'title',
      'count',
      'slug',
    ])
  })

  it('encodes and escapes', async () => {
    expect(await value(textKind, 'héllo 😀', 'base64')).toBe('aMOpbGxvIPCfmIA=')
    expect(await value(textKind, '<<??>>', 'base64url')).toBe('PDw_Pz4-')
    expect(await value(textKind, 'a b&c/d', 'urlEncode')).toBe('a%20b%26c%2Fd')
    expect(await value(textKind, `<a href="x">'&'</a>`, 'html')).toBe(
      '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;'
    )
    expect(await value(textKind, `it's "x"\n`, 'js')).toBe(`'it\\'s "x"\\n'`)
    expect(await value(textKind, `say "hi"`, 'json')).toBe('"say \\"hi\\""')
    expect(await value(textKind, `it's $HOME`, 'shell')).toBe(`'it'\\''s $HOME'`)
  })

  it('base64 and urlEncode reverse to their decoders', () => {
    expect(find(textKind, 'x', 'base64').reverse).toBe('base64:decode')
    expect(find(textKind, 'x', 'urlEncode').reverse).toBe('url:decode')
  })

  it('splits words across cases', () => {
    expect(words('helloWorld HTTPServer snake_case-kebab')).toEqual([
      'hello',
      'World',
      'HTTP',
      'Server',
      'snake',
      'case',
      'kebab',
    ])
  })

  it('changes case and slugs', async () => {
    expect(await value(textKind, 'Hello big World', 'camel')).toBe('helloBigWorld')
    expect(await value(textKind, 'helloBigWorld', 'snake')).toBe('hello_big_world')
    expect(await value(textKind, 'Hello big World', 'kebab')).toBe('hello-big-world')
    expect(await value(textKind, 'hello_big_world', 'title')).toBe('Hello Big World')
    expect(await value(textKind, 'Çok Güzel Şey! 2026', 'slug')).toBe('cok-guzel-sey-2026')
  })

  it('counts characters, bytes and lines', async () => {
    expect(await value(textKind, 'héllo 😀', 'count')).toBe('characters: 7 · bytes: 11 · lines: 1')
  })
})
