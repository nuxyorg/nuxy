// cspell:words héllo
import { describe, it, expect } from 'vitest'
import { parsePath, queryJson, splitJsonQuery, PathError } from '../utils/json-path.ts'

const DOC = {
  data: { items: [{ id: 1, name: 'a' }, { id: 2, name: 'b' }, { id: 3 }] },
  users: [{ email: 'x@example.com' }, { email: 'y@example.com' }],
  'odd key': 7,
  n: 5,
}

const q = (path: string) => queryJson(DOC, path)

function errorCode(fn: () => unknown): string | undefined {
  try {
    fn()
  } catch (err) {
    return err instanceof PathError ? err.code : 'other'
  }
  return undefined
}

describe('json-path', () => {
  describe('valid paths', () => {
    it.each([
      ['.', [DOC]],
      ['.n', [5]],
      ['.data.items[0].name', ['a']],
      ['.data.items[-1].id', [3]],
      ['.users[].email', ['x@example.com', 'y@example.com']],
      ['.data.items[].id', [1, 2, 3]],
      ['."odd key"', [7]],
      ['.["odd key"]', [7]],
      ['.data["items"][1].id', [2]],
      ['keys', [['data', 'n', 'odd key', 'users']]],
      ['.data.items | length', [3]],
      ['.users[0] | keys', [['email']]],
      ['.data | .items | .[0] | .id', [1]],
      ['.users[] | .email', ['x@example.com', 'y@example.com']],
      ['  .n  ', [5]],
    ])('%s', (path, expected) => {
      expect(q(path)).toEqual(expected)
    })

    it('length of strings, objects and null', () => {
      expect(queryJson('héllo', 'length')).toEqual([5])
      expect(queryJson({ a: 1, b: 2 }, 'length')).toEqual([2])
      expect(queryJson(null, 'length')).toEqual([0])
    })

    it('iterates object values', () => {
      expect(queryJson({ a: 1, b: 2 }, '.[]')).toEqual([1, 2])
    })
  })

  describe('missing keys and out-of-range indices', () => {
    it('return null, like jq', () => {
      expect(q('.missing')).toEqual([null])
      expect(q('.data.missing.deeper')).toEqual([null])
      expect(q('.data.items[9]')).toEqual([null])
      expect(q('.data.items[-9]')).toEqual([null])
      expect(q('.data.items[].name')).toEqual(['a', 'b', null])
    })
  })

  describe('type errors', () => {
    it.each([
      ['.n.x', 'notObject'],
      ['.n[0]', 'notIndexable'],
      ['.n[]', 'notIterable'],
      ['.n | keys', 'noKeys'],
      ['.data.items[0].id | length', undefined],
    ])('%s → %s', (path, code) => {
      expect(errorCode(() => q(path))).toBe(code)
    })
  })

  describe('rejects anything outside the subset', () => {
    it.each([
      ['map(.id)', 'unsupported'],
      ['.users | select(.email)', 'unsupported'],
      ['.a + .b', 'syntax'],
      ['$ENV', 'syntax'],
      ['.a[1:2]', 'syntax'],
      ['.a[', 'syntax'],
      ['.[]?', 'syntax'],
      ['..', 'syntax'],
      ['env', 'unsupported'],
      ['input', 'unsupported'],
      ['', 'syntax'],
      ['.a |', 'syntax'],
      ['."unterminated', 'syntax'],
    ])('%s → %s', (path, code) => {
      expect(errorCode(() => parsePath(path))).toBe(code)
    })
  })

  describe('splitJsonQuery', () => {
    it('splits at the first "|" outside a JSON string', () => {
      expect(splitJsonQuery('{"a":"x|y"} | .a')).toEqual({ json: '{"a":"x|y"}', path: '.a' })
      expect(splitJsonQuery('[1,2]|length')).toEqual({ json: '[1,2]', path: 'length' })
      expect(splitJsonQuery('{"a":"\\"|"} | .a')).toEqual({ json: '{"a":"\\"|"}', path: '.a' })
    })

    it('returns null without a path', () => {
      expect(splitJsonQuery('{"a":"x|y"}')).toBeNull()
      expect(splitJsonQuery('[1]')).toBeNull()
    })
  })
})
