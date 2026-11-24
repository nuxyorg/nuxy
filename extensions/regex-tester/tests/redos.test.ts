import { describe, it, expect } from 'vitest'
import { checkRedos } from '../utils/redos.ts'
import { parsePattern } from '../utils/tokenize.ts'
import type { Flavour } from '../types.ts'

const check = (src: string, flavour: Flavour = 'js') =>
  checkRedos(parsePattern(src, flavour).root, src, flavour)

describe('checkRedos', () => {
  it.each([
    '(a+)+$',
    '(a*)*b',
    '(a|aa)*$',
    '^(\\w+\\s?)*$',
    '(\\d+)*x',
    '(\\w|\\d)+$',
    '^(a+)+b',
    '(.*a){1,}b',
    '(?:x+x+)+y',
  ])('flags the catastrophic pattern %s', (src) => {
    expect(check(src).risky).toBe(true)
  })

  it.each([
    'a+$',
    '^(?:\\w+\\s)*\\w*$',
    '(ab)+',
    '(a|b)*c',
    '(cat|dog)+',
    '(a|ab)*c',
    '\\d+-\\d+',
    '(\\w+\\s)*',
    '^[a-z]+(?:-[a-z]+)*$',
    '(?:\\d{1,3}\\.){3}\\d{1,3}',
  ])('passes the safe pattern %s', (src) => {
    expect(check(src).risky).toBe(false)
  })

  it('suggests the README rewrite for (\\w+\\s?)*', () => {
    expect(check('^(\\w+\\s?)*$').fix).toBe('^(?:\\w+\\s)*\\w*$')
  })

  it('suggests a single quantifier for (a+)+', () => {
    expect(check('(a+)+$').fix).toBe('a+$')
    expect(check('^(a*)*b').fix).toBe('^a*b')
  })

  it('suggests an atomic group for overlapping alternatives (PCRE), advice for JS', () => {
    expect(check('(a|aa)*$', 'pcre').fix).toBe('(?>a|aa)*$')
    const js = check('(a|aa)*$')
    expect(js.fix).toBeNull()
    expect(js.advice).toBe('exclusive')
  })

  it('every suggested fix passes the check itself', () => {
    for (const src of ['(a+)+$', '^(\\w+\\s?)*$', '(\\d+)*x', '^(a*)*b']) {
      const fix = check(src).fix
      expect(fix).toBeTruthy()
      expect([src, check(fix!).risky]).toEqual([src, false])
    }
  })

  it('every JS fix matches the same strings as the original on samples', () => {
    const samples = ['', 'a', 'aa', 'ab ', 'hello world', 'hello  world', 'x', 'aab', '12x']
    for (const src of ['(a+)+$', '^(\\w+\\s?)*$', '(\\d+)*x', '^(a*)*b']) {
      const fix = check(src).fix!
      for (const s of samples) {
        expect([src, s, new RegExp(fix).test(s)]).toEqual([src, s, new RegExp(src).test(s)])
      }
    }
  })
})
