import { describe, it, expect } from 'vitest'
import {
  byteToUtf16,
  codePointToUtf16,
  fromOmnibar,
  highlightLines,
  lineCol,
  toOmnibar,
  visibleWhitespace,
  visibleWindow,
} from '../utils/text.ts'
import type { Match } from '../types.ts'

const m = (start: number, end: number, groups: Match['groups'] = []): Match => ({
  start,
  end,
  text: '',
  groups,
})

describe('lineCol', () => {
  it('is 1-based', () => {
    expect(lineCol('ab\ncd', 0)).toEqual({ line: 1, col: 1 })
    expect(lineCol('ab\ncd', 4)).toEqual({ line: 2, col: 2 })
  })
})

describe('visibleWhitespace', () => {
  it('makes spaces, tabs and line breaks visible', () => {
    expect(visibleWhitespace('a b\tc\nd\r')).toBe('a·b→c↵d␍')
  })
})

describe('omnibar text (Ctrl+E)', () => {
  it('line breaks become ⏎ and back', () => {
    expect(toOmnibar('a\nb\r\nc')).toBe('a⏎b⏎c')
    expect(fromOmnibar('a⏎b⏎c')).toBe('a\nb\nc')
    expect(fromOmnibar(toOmnibar('x\ny'))).toBe('x\ny')
  })
})

describe('offset conversion', () => {
  it('code points (Python) to UTF-16', () => {
    const map = codePointToUtf16('a😀b')
    expect([0, 1, 2, 3].map(map)).toEqual([0, 1, 3, 4])
  })

  it('UTF-8 bytes (Go, grep) to UTF-16', () => {
    const map = byteToUtf16('aé😀b')
    // a=1 byte, é=2, 😀=4, b=1
    expect([0, 1, 3, 7, 8].map(map)).toEqual([0, 1, 2, 4, 5])
  })
})

describe('highlightLines', () => {
  it('splits the text into lines of plain and matched pieces, alternating colours', () => {
    const lines = highlightLines('ab cd\nef', [m(0, 2), m(3, 5), m(6, 8)], 1)
    expect(lines).toHaveLength(2)
    expect(lines[0].pieces).toEqual([
      { text: 'ab', match: 0, alt: false, selected: false, group: null },
      { text: ' ', match: null, alt: false, selected: false, group: null },
      { text: 'cd', match: 1, alt: true, selected: true, group: null },
    ])
    expect(lines[1].pieces[0]).toMatchObject({ text: 'ef', match: 2, alt: false })
  })

  it('underlines the selected match groups', () => {
    const lines = highlightLines(
      'abc',
      [m(0, 3, [{ index: 1, name: null, value: 'b', start: 1, end: 2 }])],
      0
    )
    expect(lines[0].pieces.map((p) => [p.text, p.group])).toEqual([
      ['a', null],
      ['b', 1],
      ['c', null],
    ])
  })

  it('a zero-length match is a caret', () => {
    const lines = highlightLines('ab', [m(1, 1)], 0)
    expect(lines[0].pieces).toEqual([
      { text: 'a', match: null, alt: false, selected: false, group: null },
      { text: '', match: 0, alt: false, selected: true, group: null, caret: true },
      { text: 'b', match: null, alt: false, selected: false, group: null },
    ])
  })

  it('a match across lines is split per line', () => {
    const lines = highlightLines('ab\ncd', [m(1, 4)], 0)
    expect(lines[0].pieces.at(-1)).toMatchObject({ text: 'b', match: 0 })
    expect(lines[1].pieces[0]).toMatchObject({ text: 'c', match: 0 })
  })
})

describe('visibleWindow', () => {
  it('keeps all lines when short', () => {
    expect(visibleWindow(10, 3, 200)).toEqual({ from: 0, to: 10 })
  })

  it('centres a window on the selected line in long text', () => {
    expect(visibleWindow(10_000, 5_000, 200)).toEqual({ from: 4_900, to: 5_100 })
    expect(visibleWindow(10_000, 10, 200)).toEqual({ from: 0, to: 200 })
    expect(visibleWindow(10_000, 9_999, 200)).toEqual({ from: 9_800, to: 10_000 })
  })
})
