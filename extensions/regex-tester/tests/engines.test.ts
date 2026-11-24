import { describe, it, expect } from 'vitest'
import {
  grepPattern,
  parseGrep,
  parsePcre2test,
  pcre2testInput,
  pcreEncodedLength,
} from '../utils/engines/pcre.ts'
import { parsePython, PYTHON_SCRIPT } from '../utils/engines/python.ts'
import { GO_HELPER_SOURCE, parseGo } from '../utils/engines/go.ts'

describe('pcre2test', () => {
  it('builds an input file: hex pattern, escaped one-line subject', () => {
    const input = pcre2testInput('a|\\/b', 'gim', 'x y\n\\é')
    const [pattern, subject] = input.split('\n')
    expect(pattern).toBe('/617c5c2f62/hex,utf,aftertext,allcaptures,global,caseless,multiline')
    expect(subject).toBe('x\\x{20}y\\x{a}\\x{5c}\\x{e9}')
  })

  it('the encoded length is what pcre2test prints for a string', () => {
    expect(pcreEncodedLength('ab')).toBe(2)
    expect(pcreEncodedLength('\n')).toBe('\\x{0a}'.length)
    expect(pcreEncodedLength('é')).toBe('\\x{e9}'.length)
    expect(pcreEncodedLength('😀')).toBe('\\x{1f600}'.length)
  })

  it('parses matches, groups and offsets from the printed after-text', () => {
    const text = 'aa cé\u{1F600}aa\nc'
    const out = [
      '/(?<y>a+)(b)?|(c)/utf,aftertext,allcaptures,global',
      '\\x{61}a\\x{20}c',
      ' 0: aa',
      ' 0+  c\\x{e9}\\x{1f600}aa\\x{0a}c',
      ' 1: aa',
      ' 2: <unset>',
      ' 3: <unset>',
      ' 0: c',
      ' 0+ \\x{e9}\\x{1f600}aa\\x{0a}c',
      ' 1: <unset>',
      ' 2: <unset>',
      ' 3: c',
      ' 0: aa',
      ' 0+ \\x{0a}c',
      ' 1: aa',
      ' 2: <unset>',
      ' 3: <unset>',
      ' 0: c',
      ' 0+ ',
      ' 1: <unset>',
      ' 2: <unset>',
      ' 3: c',
    ].join('\n')
    const r = parsePcre2test(out, text, ['y', null, null])
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.matches.map((m) => [m.start, m.end, m.text])).toEqual([
      [0, 2, 'aa'],
      [3, 4, 'c'],
      [7, 9, 'aa'],
      [10, 11, 'c'],
    ])
    expect(r.matches[0].groups).toEqual([
      { index: 1, name: 'y', value: 'aa', start: null, end: null },
      { index: 2, name: null, value: null, start: null, end: null },
      { index: 3, name: null, value: null, start: null, end: null },
    ])
  })

  it('a literal backslash in the text does not confuse the offsets', () => {
    const text = 'ab\\x{41}'
    const out = [' 0: x', ' 0+ {41}'].join('\n')
    const r = parsePcre2test(out, text, [])
    expect(r.ok && r.matches.map((m) => [m.start, m.end])).toEqual([[3, 4]])
  })

  it('reports compile errors and the match limit', () => {
    expect(
      parsePcre2test('/(/utf\nFailed: error 114 at offset 1: missing closing parenthesis\n', '', [])
    ).toEqual({ ok: false, error: 'missing closing parenthesis (offset 1)' })
    expect(parsePcre2test('Failed: error -47: match limit exceeded', 'x', [])).toEqual({
      ok: false,
      error: 'match limit exceeded',
      limit: true,
    })
    expect(parsePcre2test('/a/\nNo match\n', 'x', [])).toEqual({ ok: true, matches: [] })
  })
})

describe('grep -P (fallback)', () => {
  it('turns the flags into inline options', () => {
    expect(grepPattern('a.b', 'gms')).toBe('(?ms)a.b')
    expect(grepPattern('a', 'g')).toBe('a')
  })

  it('parses NUL-separated byte offsets, first match without g', () => {
    const text = 'é ab ab'
    const out = '3:ab\u00006:ab\u0000'
    expect(parseGrep(out, text, true).map((m) => [m.start, m.end, m.text])).toEqual([
      [2, 4, 'ab'],
      [5, 7, 'ab'],
    ])
    expect(parseGrep(out, text, false)).toHaveLength(1)
  })
})

describe('python3', () => {
  it('the script reads the pattern and text from files, never argv', () => {
    expect(PYTHON_SCRIPT).toContain("open(os.path.join(d, 'pattern')")
    expect(PYTHON_SCRIPT).toContain("open(os.path.join(d, 'text')")
  })

  it('parses code point offsets into UTF-16', () => {
    const text = '😀ab'
    const out = JSON.stringify({
      ok: true,
      names: ['x', null],
      matches: [
        [
          1,
          3,
          [
            [1, 2],
            [-1, -1],
          ],
        ],
      ],
      truncated: false,
    })
    const r = parsePython(out, text)
    expect(r).toEqual({
      ok: true,
      truncated: false,
      matches: [
        {
          start: 2,
          end: 4,
          text: 'ab',
          groups: [
            { index: 1, name: 'x', value: 'a', start: 2, end: 3 },
            { index: 2, name: null, value: null, start: null, end: null },
          ],
        },
      ],
    })
  })

  it('passes errors through', () => {
    expect(parsePython('{"ok":false,"error":"bad"}', '')).toEqual({ ok: false, error: 'bad' })
    expect(parsePython('garbage', '').ok).toBe(false)
  })
})

describe('go', () => {
  it('the helper reads the pattern and text from files', () => {
    expect(GO_HELPER_SOURCE).toContain('filepath.Join(dir, "pattern")')
    expect(GO_HELPER_SOURCE).toContain('filepath.Join(dir, "text")')
  })

  it('parses byte offsets into UTF-16', () => {
    const text = 'é ab'
    const out = JSON.stringify({
      ok: true,
      names: ['n', ''],
      matches: [[3, 5, 3, 4, -1, -1]],
      truncated: false,
    })
    expect(parseGo(out, text)).toEqual({
      ok: true,
      truncated: false,
      matches: [
        {
          start: 2,
          end: 4,
          text: 'ab',
          groups: [
            { index: 1, name: 'n', value: 'a', start: 2, end: 3 },
            { index: 2, name: null, value: null, start: null, end: null },
          ],
        },
      ],
    })
  })
})
