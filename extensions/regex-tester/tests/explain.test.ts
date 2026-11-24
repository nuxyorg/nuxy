import { describe, it, expect } from 'vitest'
import { explain } from '../utils/explain.ts'
import { parsePattern } from '../utils/tokenize.ts'
import type { Flavour } from '../types.ts'
import { t } from './helpers.ts'

const lines = (src: string, flags = '', flavour: Flavour = 'js') =>
  explain(parsePattern(src, flavour).root, { t, flags }).map(
    (l) => `${'  '.repeat(l.depth)}${l.text}`
  )
const text = (src: string, flags = '', flavour: Flavour = 'js') =>
  lines(src, flags, flavour).join('\n')

describe('explain', () => {
  it('README example: a named group with a counted digit', () => {
    expect(lines('(?<year>\\d{4})')).toEqual([
      'named group “year”:',
      '  a digit (0–9), exactly 4 times',
    ])
  })

  it('literals: runs of characters are one line', () => {
    expect(lines('abc')).toEqual(['the text “abc”'])
    expect(lines('a\\.b')).toEqual(['the text “a.b”'])
    expect(lines('ab+')).toEqual(['the character “a”', 'the character “b”, one or more times'])
  })

  it('character escapes', () => {
    expect(lines('\\d\\D\\w\\W\\s\\S')).toEqual([
      'a digit (0–9)',
      'any character except a digit',
      'a word character (letter, digit or _)',
      'any character except a word character',
      'a whitespace character',
      'any character except whitespace',
    ])
  })

  it('the dot depends on the s flag', () => {
    expect(lines('.')).toEqual(['any character except a line break'])
    expect(lines('.', 's')).toEqual(['any character'])
  })

  it('anchors depend on the m flag', () => {
    expect(lines('^$')).toEqual(['start of the text', 'end of the text'])
    expect(lines('^$', 'm')).toEqual(['start of a line', 'end of a line'])
    expect(lines('\\b\\B')).toEqual(['a word boundary', 'not a word boundary'])
    expect(lines('\\A\\z\\Z', '', 'pcre')).toEqual([
      'start of the text',
      'end of the text',
      'end of the text (before a final line break)',
    ])
  })

  it('every quantifier', () => {
    expect(lines('a*b+c?d{2}e{2,}f{2,5}g*?h++', '', 'pcre')).toEqual([
      'the character “a”, zero or more times',
      'the character “b”, one or more times',
      'the character “c”, optional',
      'the character “d”, exactly 2 times',
      'the character “e”, 2 or more times',
      'the character “f”, between 2 and 5 times',
      'the character “g”, zero or more times (lazy: as few as possible)',
      'the character “h”, one or more times (possessive: never gives back)',
    ])
  })

  it('every group kind, nested', () => {
    expect(lines('(a(?:b)(?=c)(?!d)(?<=e)(?<!f))')).toEqual([
      'group 1:',
      '  the character “a”',
      '  group (not captured):',
      '    the character “b”',
      '  followed by:',
      '    the character “c”',
      '  not followed by:',
      '    the character “d”',
      '  preceded by:',
      '    the character “e”',
      '  not preceded by:',
      '    the character “f”',
    ])
    expect(lines('(?>a)(?i:b)(?i)(?#note)', '', 'pcre')).toEqual([
      'atomic group (no backtracking into it):',
      '  the character “a”',
      'with flags “i”:',
      '  the character “b”',
      'flags “i” from here on',
      'comment: note',
    ])
  })

  it('a quantified group says how often on the group line', () => {
    expect(lines('(ab)+')).toEqual(['group 1, one or more times:', '  the text “ab”'])
  })

  it('alternation', () => {
    expect(lines('cat|dog')).toEqual([
      'one of these alternatives:',
      '  alternative 1:',
      '    the text “cat”',
      '  alternative 2:',
      '    the text “dog”',
    ])
  })

  it('character classes, including the edge cases', () => {
    expect(lines('[a-z_\\d]')).toEqual(['one of: a–z, “_”, a digit (0–9)'])
    expect(lines('[^-]')).toEqual(['any character except: “-”'])
    expect(lines('[]a]', '', 'pcre')).toEqual(['one of: “]”, “a”'])
    expect(lines('[]', '', 'js')).toEqual(['nothing (an empty class never matches)'])
    expect(lines('[^]', '', 'js')).toEqual(['any character'])
    expect(lines('[[:alpha:]]', '', 'pcre')).toEqual(['one of: POSIX class “alpha”'])
  })

  it('back-references, properties, controls and recursion', () => {
    expect(lines('(a)\\1\\k<n>', '', 'js')).toContain('the same text as group 1')
    expect(lines('(?<n>a)\\k<n>')).toContain('the same text as group “n”')
    expect(lines('\\p{L}\\P{Lu}', 'u')).toEqual([
      'a character with the Unicode property “L”',
      'a character without the Unicode property “Lu”',
    ])
    expect(lines('\\n\\t\\r')).toEqual(['a line feed', 'a tab', 'a carriage return'])
    expect(lines('(?R)', '', 'pcre')).toEqual(['the whole pattern again (recursion)'])
  })

  it('the empty pattern', () => {
    expect(lines('')).toEqual(['nothing (matches the empty string everywhere)'])
  })

  it('explains a realistic pattern without a key leaking through', () => {
    const out = text('^(?<user>[\\w.+-]+)@(?<host>[\\w-]+(?:\\.[\\w-]+)+)$', 'u')
    expect(out).not.toMatch(/explain\./)
  })
})
