// cspell:words dsuy
import { describe, it, expect } from 'vitest'
import { parseQuery, formatQuery, withFlavour } from '../utils/parse-query.ts'

const D = { flags: 'gm', flavour: 'js' as const }

describe('parseQuery', () => {
  it('a bare pattern uses the default flags and flavour', () => {
    expect(parseQuery('\\d{3}-\\d{4}', D)).toEqual({
      flavour: 'js',
      source: '\\d{3}-\\d{4}',
      flags: 'gm',
      replacement: null,
      error: null,
    })
  })

  it('a literal carries its own flags', () => {
    expect(parseQuery('/^foo/gim', D)).toMatchObject({ source: '^foo', flags: 'gim' })
    expect(parseQuery('/^foo/', D)).toMatchObject({ source: '^foo', flags: '' })
  })

  it('escaped slashes stay in the literal', () => {
    expect(parseQuery('/a\\/b/g', D)).toMatchObject({ source: 'a\\/b', flags: 'g' })
  })

  it('a slash inside a character class does not end the literal', () => {
    expect(parseQuery('/[/]+x/g', D)).toMatchObject({ source: '[/]+x', flags: 'g' })
  })

  it('an unterminated literal is an error', () => {
    expect(parseQuery('/abc', D).error).toEqual({ key: 'unterminated' })
  })

  it('validates flags', () => {
    expect(parseQuery('/a/gq', D).error).toEqual({ key: 'flagUnknown', vars: { flag: 'q' } })
    expect(parseQuery('/a/gg', D).error).toEqual({ key: 'flagDuplicate', vars: { flag: 'g' } })
    expect(parseQuery('/a/uv', D).error).toEqual({ key: 'flagsUV' })
    expect(parseQuery('/a/dsuy', D).error).toBeNull()
    // `x` is fine for PCRE and Python, not for JS.
    expect(parseQuery('pcre: /a b/x', D).error).toBeNull()
    expect(parseQuery('/a b/x', D).error).toEqual({ key: 'flagUnknown', vars: { flag: 'x' } })
  })

  it('splits the replacement after a literal (→ or ->)', () => {
    expect(parseQuery('/(\\w+)@(\\w+)/g → $2:$1', D)).toMatchObject({
      source: '(\\w+)@(\\w+)',
      flags: 'g',
      replacement: '$2:$1',
    })
    expect(parseQuery('/(\\d{2})\\.(\\d{2})/g->$2-$1', D)).toMatchObject({
      replacement: '$2-$1',
    })
    expect(parseQuery('/x/g → ', D)).toMatchObject({ replacement: '' })
  })

  it('never splits at an arrow inside the pattern', () => {
    expect(parseQuery('/a->b/g', D)).toMatchObject({ source: 'a->b', replacement: null })
    expect(parseQuery('/a→b/g → c', D)).toMatchObject({ source: 'a→b', replacement: 'c' })
    expect(parseQuery('(?<=->)\\w+', D)).toMatchObject({ source: '(?<=->)\\w+', replacement: null })
    expect(parseQuery('[->]x', D)).toMatchObject({ source: '[->]x', replacement: null })
  })

  it('a bare pattern splits only at an arrow with spaces around it', () => {
    expect(parseQuery('(\\d+) -> <$1>', D)).toMatchObject({
      source: '(\\d+)',
      replacement: '<$1>',
    })
    expect(parseQuery('a → b', D)).toMatchObject({ source: 'a', replacement: 'b' })
  })

  it('reads the flavour prefix', () => {
    expect(parseQuery('py: (?P<year>\\d{4})', D)).toMatchObject({
      flavour: 'py',
      source: '(?P<year>\\d{4})',
    })
    expect(parseQuery('pcre:/a++/g', D)).toMatchObject({ flavour: 'pcre', source: 'a++' })
    expect(parseQuery('go: a|b', D)).toMatchObject({ flavour: 'go', source: 'a|b' })
    expect(parseQuery('js: x', { flags: 'g', flavour: 'py' })).toMatchObject({ flavour: 'js' })
    expect(parseQuery('x', { flags: 'g', flavour: 'py' })).toMatchObject({ flavour: 'py' })
    // Not a known prefix: part of the pattern.
    expect(parseQuery('http: x', D)).toMatchObject({ flavour: 'js', source: 'http: x' })
  })

  it('drops default flags another flavour does not know', () => {
    expect(parseQuery('go: a', { flags: 'gmd', flavour: 'js' })).toMatchObject({
      flags: 'gm',
      error: null,
    })
  })

  it('the empty query is an empty pattern', () => {
    expect(parseQuery('', D)).toMatchObject({ source: '', error: null })
    expect(parseQuery('py:', D)).toMatchObject({ source: '', flavour: 'py' })
  })
})

describe('formatQuery / withFlavour', () => {
  it('formats a literal', () => {
    expect(formatQuery({ flavour: 'js', source: 'a/b', flags: 'g', replacement: null })).toBe(
      '/a\\/b/g'
    )
    expect(formatQuery({ flavour: 'py', source: 'a', flags: '', replacement: '$1' })).toBe(
      'py: /a/ → $1'
    )
  })

  it('round-trips through parseQuery', () => {
    for (const q of ['/a\\/b/g', 'py: /a/i → x', 'pcre: /a++/g']) {
      const p = parseQuery(q, D)
      expect(parseQuery(formatQuery(p), D)).toEqual(p)
    }
  })

  it('withFlavour swaps the prefix and keeps the rest', () => {
    expect(withFlavour('/a/g', 'pcre')).toBe('pcre: /a/g')
    expect(withFlavour('pcre: /a/g', 'py')).toBe('py: /a/g')
    expect(withFlavour('go: a b', 'js')).toBe('a b')
    expect(withFlavour('', 'go')).toBe('go: ')
  })
})
