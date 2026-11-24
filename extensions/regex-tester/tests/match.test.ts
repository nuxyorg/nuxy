// cspell:words abcb
import { describe, it, expect } from 'vitest'
import { buildReplacement, captureNames, runMatch } from '../utils/match-kernel.ts'
import type { MatchRequest } from '../types.ts'

const req = (source: string, flags: string, text: string, over: Partial<MatchRequest> = {}) =>
  runMatch({ source, flags, text, replacement: null, limit: 10_000, ...over })

describe('runMatch', () => {
  it('finds every match with its offsets', () => {
    const r = req('\\d+', 'g', 'a1 b22 c333')
    expect(r.matches.map((m) => [m.start, m.end, m.text])).toEqual([
      [1, 2, '1'],
      [4, 6, '22'],
      [8, 11, '333'],
    ])
    expect(r.truncated).toBe(false)
  })

  it('without g only the first match', () => {
    expect(req('\\d+', '', 'a1 b22').matches).toHaveLength(1)
  })

  it('zero-length matches do not loop forever (/x*/g)', () => {
    const r = req('x*', 'g', 'abc')
    expect(r.matches.map((m) => [m.start, m.end])).toEqual([
      [0, 0],
      [1, 1],
      [2, 2],
      [3, 3],
    ])
  })

  it('zero-length matches step over a whole code point with u / v', () => {
    const text = '😀a'
    expect(req('', 'gu', text).matches.map((m) => m.start)).toEqual([0, 2, 3])
    expect(req('', 'gv', text).matches.map((m) => m.start)).toEqual([0, 2, 3])
    // Without u the step is one UTF-16 unit.
    expect(req('', 'g', text).matches.map((m) => m.start)).toEqual([0, 1, 2, 3])
  })

  it('matches Unicode properties and sets with u and v', () => {
    expect(req('\\p{L}+', 'gu', 'ça va').matches.map((m) => m.text)).toEqual(['ça', 'va'])
    expect(req('[\\p{L}--[a-z]]', 'gv', 'aÉb').matches.map((m) => m.text)).toEqual(['É'])
  })

  it('named and optional groups: unset (undefined) is not the empty string', () => {
    const r = req('(?<word>\\w+)(-)?(x?)', 'g', 'ab-cd')
    expect(r.matches[0].groups).toEqual([
      { index: 1, name: 'word', value: 'ab', start: 0, end: 2 },
      { index: 2, name: null, value: '-', start: 2, end: 3 },
      { index: 3, name: null, value: '', start: 3, end: 3 },
    ])
    expect(r.matches[1].groups[1]).toEqual({
      index: 2,
      name: null,
      value: null,
      start: null,
      end: null,
    })
  })

  it('the d indices drive the group offsets, also for repeated values', () => {
    const r = req('(a)(a)', '', 'xaa')
    expect(r.matches[0].groups.map((g) => [g.start, g.end])).toEqual([
      [1, 2],
      [2, 3],
    ])
  })

  it('caps the number of matches', () => {
    const r = req('a', 'g', 'aaaaa', { limit: 3 })
    expect(r.matches).toHaveLength(3)
    expect(r.truncated).toBe(true)
  })

  it('the sticky flag matches only at lastIndex', () => {
    expect(req('a', 'gy', 'aab').matches).toHaveLength(2)
    expect(req('b', 'y', 'ab').matches).toHaveLength(0)
  })

  it('reports a syntax error', () => {
    expect(() => req('(', 'g', 'x')).toThrow(SyntaxError)
  })

  it('stops at the deadline between matches (main-thread fallback)', () => {
    const r = req('a', 'g', 'a'.repeat(100), { deadline: performance.now() - 1 })
    expect(r.partial).toBe(true)
    expect(r.matches.length).toBeLessThan(100)
  })

  it('previews the replacement with the changed spans', () => {
    const r = req('(\\d{2})\\.(\\d{2})\\.(\\d{4})', 'g', 'on 24.11.2026 and 01.02.2027', {
      replacement: '$3-$2-$1',
    })
    expect(r.replaced).toEqual({
      text: 'on 2026-11-24 and 2027-02-01',
      spans: [
        { start: 3, end: 13 },
        { start: 18, end: 28 },
      ],
    })
  })

  it('the replacement agrees with String.prototype.replace', () => {
    const cases: Array<[string, string, string, string]> = [
      ['(\\w+)@(\\w+)', 'g', 'a@b c@d', '$2:$1'],
      ['(?<y>\\d+)', 'g', 'x1y22', '[$<y>]'],
      ['o', 'g', 'foo', "$$-$&-$`-$'"],
      ['(a)', 'g', 'aa', '$2$1$10$01'],
      ['x*', 'g', 'abc', '-'],
      ['b', '', 'abcb', '<$&>'],
      ['(a)|(b)', 'g', 'ab', '[$1|$2]'],
      ['(?<n>a)', 'g', 'a', '$<missing>$<n'],
    ]
    for (const [source, flags, text, rep] of cases) {
      const r = req(source, flags, text, { replacement: rep })
      expect(r.replaced?.text).toBe(text.replace(new RegExp(source, flags), rep))
    }
  })
})

describe('captureNames', () => {
  it('lists the capture groups in order', () => {
    expect(captureNames('(a)(?:b)(?<n>c)(?=d)(?<!e)[(](\\()(?<m>f)')).toEqual([
      null,
      'n',
      null,
      'm',
    ])
    expect(captureNames('(?P<py>x)')).toEqual(['py'])
    expect(captureNames("(?'q'x)")).toEqual(['q'])
  })
})

describe('buildReplacement', () => {
  it('works from engine matches (other flavours)', () => {
    const r = buildReplacement(
      'ab',
      [
        {
          start: 0,
          end: 1,
          text: 'a',
          groups: [{ index: 1, name: 'x', value: 'a', start: null, end: null }],
        },
      ],
      '<$<x>$1>'
    )
    expect(r).toEqual({ text: '<aa>b', spans: [{ start: 0, end: 4 }] })
  })
})
