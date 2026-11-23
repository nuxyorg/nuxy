import { describe, it, expect } from 'vitest'
import { jsonKind, jsonErrorDetail, LARGE_JSON } from '../utils/kinds/json.ts'
import { ctx, find, ids, value } from './helpers.ts'

const API = '{"data":{"items":[{"id":1,"name":"a"},{"id":2,"name":"b"}]},"ok":true}'

describe('json kind', () => {
  it('scores 0.99 for objects and arrays, 0.5 for broken JSON, 0 otherwise', () => {
    expect(jsonKind.detect('{"a":1}')).toBe(0.99)
    expect(jsonKind.detect('[1]')).toBe(0.99)
    expect(jsonKind.detect('{"a":1')).toBe(0.5)
    expect(jsonKind.detect('[1,')).toBe(0.5)
    expect(jsonKind.detect('"just a string"')).toBe(0)
    expect(jsonKind.detect('42')).toBe(0)
    expect(jsonKind.detect('hello')).toBe(0)
  })

  it('offers pretty (settings indent first), minify, sort, validate, YAML, TS and escape', () => {
    expect(ids(jsonKind, API)).toEqual([
      'pretty2',
      'pretty4',
      'prettyTab',
      'minify',
      'sortKeys',
      'validate',
      'yaml',
      'typescript',
      'escape',
    ])
    const tab = ctx({ settings: { ...ctx().settings, jsonIndent: 'tab' } })
    expect(ids(jsonKind, API, tab).slice(0, 3)).toEqual(['prettyTab', 'pretty2', 'pretty4'])
  })

  it('formats and minifies', async () => {
    expect(await value(jsonKind, '{"b":1,"a":[1,2]}', 'pretty2')).toBe(
      '{\n  "b": 1,\n  "a": [\n    1,\n    2\n  ]\n}'
    )
    expect(await value(jsonKind, '{"a":[1]}', 'pretty4')).toBe('{\n    "a": [\n        1\n    ]\n}')
    expect(await value(jsonKind, '{"a":1}', 'prettyTab')).toBe('{\n\t"a": 1\n}')
    expect(await value(jsonKind, '{ "a" : [ 1 , 2 ] }', 'minify')).toBe('{"a":[1,2]}')
  })

  it('sorts keys recursively', async () => {
    expect(await value(jsonKind, '{"b":{"d":1,"c":2},"a":[{"z":1,"y":2}]}', 'sortKeys')).toBe(
      '{\n  "a": [\n    {\n      "y": 2,\n      "z": 1\n    }\n  ],\n  "b": {\n    "c": 2,\n    "d": 1\n  }\n}'
    )
  })

  it('validates with a summary', async () => {
    expect(await value(jsonKind, API, 'validate')).toBe('Valid JSON · object, 2 keys')
    expect(await value(jsonKind, '[1]', 'validate')).toBe('Valid JSON · array, 1 item')
  })

  it('escapes as a string literal', async () => {
    expect(await value(jsonKind, '{"a":"b"}', 'escape')).toBe('"{\\"a\\":\\"b\\"}"')
  })

  it('marks YAML and TypeScript as expensive with highlighting', () => {
    expect(find(jsonKind, API, 'yaml')).toMatchObject({ expensive: true, language: 'yaml' })
    expect(find(jsonKind, API, 'typescript')).toMatchObject({
      expensive: true,
      language: 'typescript',
    })
    expect(find(jsonKind, API, 'pretty2').language).toBe('json')
  })

  it('broken JSON gets a single validation error row', async () => {
    const list = jsonKind.conversions('{"a":1', ctx())
    expect(list.map((c) => c.id)).toEqual(['validate'])
    expect(list[0].tone).toBe('error')
    expect(list[0].label).toBe('Invalid JSON')
    expect(await list[0].run()).toMatch(/^Line 1, column 7: /)
  })

  it('reports error positions in multi-line input with a caret excerpt', () => {
    const input = '{\n  "a": 1,\n  "b" 2\n}'
    const d = jsonErrorDetail(input)
    expect(d.line).toBe(3)
    expect(d.column).toBe(7)
    expect(d.excerpt).toBe('  "b" 2\n      ^')
  })

  it('reports an unexpected end at the end of the input', () => {
    const d = jsonErrorDetail('[1,\n2,')
    expect(d.line).toBe(2)
    expect(d.excerpt.split('\n')[0]).toBe('2,')
  })

  it('over 5 MB offers only validate and minify', () => {
    const big = `[${'"x",'.repeat(Math.ceil(LARGE_JSON / 4))}"x"]`
    expect(big.length).toBeGreaterThan(LARGE_JSON)
    expect(ids(jsonKind, big)).toEqual(['validate', 'minify'])
  })

  describe('path query', () => {
    it('puts the path result first', async () => {
      const input = `${API} | .data.items[].id`
      expect(ids(jsonKind, input)[0]).toBe('path')
      expect(find(jsonKind, input, 'path').label).toBe('Path .data.items[].id')
      expect(await value(jsonKind, input, 'path')).toBe('1\n2')
    })

    it('prints strings raw and other values as JSON', async () => {
      expect(await value(jsonKind, `${API} | .data.items[0].name`, 'path')).toBe('a')
      expect(await value(jsonKind, `${API} | .data.items[0]`, 'path')).toBe(
        '{\n  "id": 1,\n  "name": "a"\n}'
      )
      expect(await value(jsonKind, `${API} | .data | keys`, 'path')).toBe('[\n  "items"\n]')
    })

    it('shows a path error as an error row', async () => {
      const conv = find(jsonKind, `${API} | .data | map(.id)`, 'path')
      expect(conv.tone).toBe('error')
      expect(await conv.run()).toMatch(/^Not supported/)
    })

    it('a "|" inside a JSON string is not a path', () => {
      expect(ids(jsonKind, '{"a":"x | y"}')[0]).toBe('pretty2')
    })
  })
})
