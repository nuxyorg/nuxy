import { describe, it, expect } from 'vitest'
import { parsePattern, type Node } from '../utils/tokenize.ts'

const root = (src: string, flavour: 'js' | 'pcre' | 'py' | 'go' = 'js') =>
  parsePattern(src, flavour).root
const items = (src: string, flavour: 'js' | 'pcre' | 'py' | 'go' = 'js'): Node[] => {
  const r = root(src, flavour)
  return r.type === 'sequence' ? r.items : [r]
}

describe('parsePattern', () => {
  it('parses a sequence of literals, escapes and anchors', () => {
    expect(items('^a\\d.$').map((n) => n.type)).toEqual([
      'anchor',
      'char',
      'escape',
      'dot',
      'anchor',
    ])
  })

  it('keeps the raw source of every node', () => {
    expect(items('a+\\w{2,3}?').map((n) => n.raw)).toEqual(['a+', '\\w{2,3}?'])
  })

  it('parses quantifiers', () => {
    const [q] = items('a{2,}?')
    expect(q).toMatchObject({ type: 'quantifier', min: 2, max: Infinity, lazy: true })
    expect(items('a++', 'pcre')[0]).toMatchObject({ type: 'quantifier', possessive: true })
    expect(items('a{,3}', 'py')[0]).toMatchObject({ type: 'quantifier', min: 0, max: 3 })
    // Not a quantifier: a literal brace.
    expect(items('a{x}').map((n) => n.type)).toEqual(['char', 'char', 'char', 'char'])
  })

  it('parses every group kind', () => {
    const kinds = (src: string, f: 'js' | 'pcre' | 'py' = 'js') =>
      items(src, f).map((n) => (n.type === 'group' ? n.kind : n.type))
    expect(kinds('(a)(?:b)(?<n>c)(?=d)(?!e)(?<=f)(?<!g)')).toEqual([
      'capture',
      'noncapture',
      'named',
      'lookahead',
      'negLookahead',
      'lookbehind',
      'negLookbehind',
    ])
    expect(kinds('(?>a)(?i:b)(?P<y>c)', 'pcre')).toEqual(['atomic', 'flags', 'named'])
  })

  it('numbers capture groups in order and remembers names', () => {
    expect(parsePattern('(a)(?:b)(?<n>c)((d))', 'js').groups).toEqual([
      { index: 1, name: null },
      { index: 2, name: 'n' },
      { index: 3, name: null },
      { index: 4, name: null },
    ])
  })

  it('parses alternation and nested groups', () => {
    const r = root('a|(b|c)d')
    expect(r.type).toBe('alternation')
    if (r.type !== 'alternation') return
    expect(r.branches).toHaveLength(2)
    const g = r.branches[1].items[0]
    expect(g.type === 'group' && g.body.type).toBe('alternation')
  })

  it('character class edge cases: []a] differs between JS and PCRE', () => {
    // JS: `[]` is an empty class, then `a` and `]`.
    expect(items('[]a]', 'js').map((n) => n.type)).toEqual(['class', 'char', 'char'])
    const pcre = items('[]a]', 'pcre')
    expect(pcre).toHaveLength(1)
    expect(pcre[0]).toMatchObject({
      type: 'class',
      negated: false,
      items: [
        { type: 'char', value: ']' },
        { type: 'char', value: 'a' },
      ],
    })
  })

  it('character class edge cases: [^-], ranges, escapes, a trailing dash', () => {
    expect(items('[^-]')[0]).toMatchObject({
      type: 'class',
      negated: true,
      items: [{ type: 'char', value: '-' }],
    })
    expect(items('[a-z\\d_-]')[0]).toMatchObject({
      items: [
        { type: 'range', from: 'a', to: 'z' },
        { type: 'escape', kind: 'digit' },
        { type: 'char', value: '_' },
        { type: 'char', value: '-' },
      ],
    })
    expect(items('[\\]]')[0]).toMatchObject({ items: [{ type: 'char', value: ']' }] })
    expect(items('[\\b]')[0]).toMatchObject({ items: [{ type: 'control', name: 'backspace' }] })
    expect(items('[[:alpha:]]', 'pcre')[0]).toMatchObject({
      items: [{ type: 'posix', name: 'alpha' }],
    })
  })

  it('parses escapes', () => {
    const kinds = items('\\b\\B\\1\\k<n>\\p{L}\\P{Lu}\\n\\t\\x41\\u{1F600}\\.').map((n) =>
      n.type === 'escape' || n.type === 'anchor' || n.type === 'control'
        ? `${n.type}:${n.type === 'control' ? n.name : n.kind}`
        : n.type
    )
    expect(kinds).toEqual([
      'anchor:wordBoundary',
      'anchor:notWordBoundary',
      'backref',
      'backref',
      'property',
      'property',
      'control:newline',
      'control:tab',
      'char',
      'char',
      'char',
    ])
    expect(items('\\A\\Z\\z', 'pcre').map((n) => n.type === 'anchor' && n.kind)).toEqual([
      'textStart',
      'textEndNewline',
      'textEnd',
    ])
    expect(items('(?R)', 'pcre')[0]).toMatchObject({ type: 'recursion' })
    expect(items('(?i)a', 'pcre')[0]).toMatchObject({ type: 'inlineFlags', on: 'i' })
    expect(items('(?P=y)', 'py')[0]).toMatchObject({ type: 'backref', ref: 'y' })
  })

  it('reports unbalanced parentheses with an offset', () => {
    expect(parsePattern('(a', 'js').error).toMatchObject({ key: 'unclosedGroup', offset: 0 })
    expect(parsePattern('a)', 'js').error).toMatchObject({ key: 'unmatchedParen', offset: 1 })
    expect(parsePattern('[a', 'js').error).toMatchObject({ key: 'unclosedClass', offset: 0 })
    expect(parsePattern('*a', 'js').error).toMatchObject({ key: 'nothingToRepeat', offset: 0 })
  })

  it('is linear: a long pattern parses fast', () => {
    const src = '(a|b)'.repeat(5000)
    const t0 = performance.now()
    parsePattern(src, 'js')
    expect(performance.now() - t0).toBeLessThan(500)
  })
})
