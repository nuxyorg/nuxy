// cspell:words Ijoxf
import { describe, it, expect } from 'vitest'
import {
  crumbs,
  inputLabels,
  omnibarText,
  popStep,
  pushStep,
  resolveInput,
} from '../utils/chain.ts'
import { t } from './helpers.ts'

describe('chain', () => {
  it('pushes and pops steps', () => {
    const one = pushStep([], 'aGk=', ['Base64'])
    const two = pushStep(one, '{"a":1}', ['JSON'])
    expect(two).toEqual([
      { input: 'aGk=', labels: ['Base64'] },
      { input: '{"a":1}', labels: ['JSON'] },
    ])
    expect(popStep(two)).toEqual({ chain: one, input: '{"a":1}' })
    expect(popStep([])).toBeNull()
  })

  it('caps the chain at 20 steps', () => {
    let chain = pushStep([], '0', ['x'])
    for (let i = 1; i < 30; i++) chain = pushStep(chain, String(i), ['x'])
    expect(chain).toHaveLength(20)
    expect(chain[0].input).toBe('10')
  })

  it('builds the breadcrumb from the steps and the current input', () => {
    const chain = pushStep([], 'eyJhIjoxfQ==', ['Base64'])
    expect(crumbs(chain, ['JSON', '.data.user'])).toEqual(['Base64', 'JSON', '.data.user'])
    expect(crumbs([], ['JSON'])).toEqual([])
  })

  it('labels an input by its top kind and JSON path', () => {
    expect(inputLabels('eyJhIjoxfQ==', t)).toEqual(['Base64'])
    expect(inputLabels('{"a":1}', t)).toEqual(['JSON'])
    expect(inputLabels('{"a":1} | .a', t)).toEqual(['JSON', '.a'])
    expect(inputLabels('', t)).toEqual(['Generate'])
  })

  it('puts multi-line results into the single-line omnibar, keeping the full value', () => {
    const full = '{\n  "a": 1,\n  "b": [\n    2\n  ]\n}'
    const shown = omnibarText(full)
    expect(shown).toBe('{ "a": 1, "b": [ 2 ] }')
    const pending = { shown, full }
    expect(resolveInput(shown, pending)).toBe(full)
    expect(resolveInput(`${shown} | .a`, pending)).toBe(`${shown} | .a`)
    expect(resolveInput('x', null)).toBe('x')
  })
})
