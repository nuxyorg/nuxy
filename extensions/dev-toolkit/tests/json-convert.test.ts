import { describe, it, expect } from 'vitest'
import { jsonToYaml } from '../utils/json-to-yaml.ts'
import { jsonToTs } from '../utils/json-to-ts.ts'

describe('jsonToYaml', () => {
  it('writes nested objects and arrays', () => {
    expect(
      jsonToYaml({
        name: 'nuxy',
        version: 1,
        tags: ['a', 'b'],
        deps: { lit: '^3', vite: null },
        items: [{ id: 1, ok: true }, { id: 2 }],
        empty: [],
        none: {},
      })
    ).toBe(
      [
        'name: nuxy',
        'version: 1',
        'tags:',
        '  - a',
        '  - b',
        'deps:',
        '  lit: ^3',
        '  vite: null',
        'items:',
        '  - id: 1',
        '    ok: true',
        '  - id: 2',
        'empty: []',
        'none: {}',
      ].join('\n')
    )
  })

  it('quotes strings that would read as something else', () => {
    expect(
      jsonToYaml({
        a: 'true',
        b: '123',
        c: '',
        d: 'x: y',
        e: ' padded',
        f: 'line\nbreak',
        g: '#comment',
        h: 'null',
        i: '- dash',
      })
    ).toBe(
      [
        'a: "true"',
        'b: "123"',
        'c: ""',
        'd: "x: y"',
        'e: " padded"',
        'f: "line\\nbreak"',
        'g: "#comment"',
        'h: "null"',
        'i: "- dash"',
      ].join('\n')
    )
  })

  it('quotes odd keys and writes top-level scalars and arrays', () => {
    expect(jsonToYaml({ 'a b': 1, 'x:y': 2 })).toBe('a b: 1\n"x:y": 2')
    expect(jsonToYaml([1, [2, 3]])).toBe('- 1\n- - 2\n  - 3')
    expect(jsonToYaml('hi')).toBe('hi')
  })
})

describe('jsonToTs', () => {
  it('names nested interfaces after their keys', () => {
    expect(
      jsonToTs({ id: 1, name: 'a', active: true, owner: { login: 'x' }, tags: ['a'], note: null })
    ).toBe(
      [
        'export interface Root {',
        '  id: number',
        '  name: string',
        '  active: boolean',
        '  owner: Owner',
        '  tags: string[]',
        '  note: null',
        '}',
        '',
        'export interface Owner {',
        '  login: string',
        '}',
      ].join('\n')
    )
  })

  it('merges array items and marks missing keys optional', () => {
    expect(jsonToTs({ items: [{ id: 1, name: 'a' }, { id: 2 }] })).toBe(
      [
        'export interface Root {',
        '  items: Item[]',
        '}',
        '',
        'export interface Item {',
        '  id: number',
        '  name?: string',
        '}',
      ].join('\n')
    )
  })

  it('writes unions, empty arrays and quoted keys', () => {
    expect(jsonToTs({ mixed: [1, 'a'], none: [], 'odd-key': 1 })).toBe(
      [
        'export interface Root {',
        '  mixed: (number | string)[]',
        '  none: unknown[]',
        "  'odd-key': number",
        '}',
      ].join('\n')
    )
  })

  it('handles a top-level array and avoids duplicate names', () => {
    expect(jsonToTs([{ a: { x: 1 }, b: { a: { y: 2 } } }])).toBe(
      [
        'export type Root = RootItem[]',
        '',
        'export interface RootItem {',
        '  a: A',
        '  b: B',
        '}',
        '',
        'export interface A {',
        '  x: number',
        '}',
        '',
        'export interface B {',
        '  a: A2',
        '}',
        '',
        'export interface A2 {',
        '  y: number',
        '}',
      ].join('\n')
    )
  })
})
