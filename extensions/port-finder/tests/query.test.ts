import { describe, it, expect } from 'vitest'
import { parseQuery, portFromEvalText } from '../utils/query.ts'
import { nextFreePort } from '../utils/free-port.ts'

describe('parseQuery', () => {
  it('empty: every socket', () => {
    expect(parseQuery('')).toEqual({ type: 'all', proto: null })
    expect(parseQuery('   ')).toEqual({ type: 'all', proto: null })
  })

  it('a port, with or without the colon', () => {
    expect(parseQuery('3000')).toEqual({ type: 'port', from: 3000, to: 3000, proto: null })
    expect(parseQuery(':3000')).toEqual({ type: 'port', from: 3000, to: 3000, proto: null })
  })

  it('a range, in either order', () => {
    expect(parseQuery('3000-3010')).toEqual({ type: 'port', from: 3000, to: 3010, proto: null })
    expect(parseQuery(':3010-3000')).toEqual({ type: 'port', from: 3000, to: 3010, proto: null })
  })

  it('a name', () => {
    expect(parseQuery('node')).toEqual({ type: 'text', text: 'node', proto: null })
    expect(parseQuery('Web Content')).toEqual({ type: 'text', text: 'web content', proto: null })
  })

  it('a PID', () => {
    expect(parseQuery('pid 4120')).toEqual({ type: 'pid', pid: 4120, proto: null })
    expect(parseQuery('PID:4120')).toEqual({ type: 'pid', pid: 4120, proto: null })
  })

  it('a protocol, alone or combined', () => {
    expect(parseQuery('tcp')).toEqual({ type: 'all', proto: 'tcp' })
    expect(parseQuery('udp 53')).toEqual({ type: 'port', from: 53, to: 53, proto: 'udp' })
    expect(parseQuery('UDP :53')).toEqual({ type: 'port', from: 53, to: 53, proto: 'udp' })
    expect(parseQuery('tcp node')).toEqual({ type: 'text', text: 'node', proto: 'tcp' })
  })

  it('free, from 3000 or from a port', () => {
    expect(parseQuery('free')).toEqual({ type: 'free', from: 3000 })
    expect(parseQuery('free 8080')).toEqual({ type: 'free', from: 8080 })
    expect(parseQuery('free :5173')).toEqual({ type: 'free', from: 5173 })
  })

  it('invalid ports', () => {
    for (const q of ['0', ':0', '70000', '65536', '1-70000', 'free 0', 'free 99999', 'pid 0']) {
      expect(parseQuery(q)).toEqual({ type: 'invalid', reason: 'port' })
    }
  })

  it('a word that only looks like a keyword is a name', () => {
    expect(parseQuery('freetube')).toEqual({ type: 'text', text: 'freetube', proto: null })
    expect(parseQuery('pid')).toEqual({ type: 'text', text: 'pid', proto: null })
  })
})

describe('portFromEvalText', () => {
  it('answers `:8080` and `port 8080` only', () => {
    expect(portFromEvalText(':8080')).toBe(8080)
    expect(portFromEvalText('port 8080')).toBe(8080)
    expect(portFromEvalText(' Port   443 ')).toBe(443)
    expect(portFromEvalText('8080')).toBeNull()
    expect(portFromEvalText(':0')).toBeNull()
    expect(portFromEvalText(':99999')).toBeNull()
    expect(portFromEvalText('port')).toBeNull()
    expect(portFromEvalText('portal 80')).toBeNull()
  })
})

describe('nextFreePort', () => {
  it('returns the start when it is free', () => {
    expect(nextFreePort(new Set([80]), 3000)).toEqual({ from: 3000, port: 3000, taken: [] })
  })

  it('skips ports in use and lists them', () => {
    expect(nextFreePort(new Set([3000, 3001, 3003]), 3000)).toEqual({
      from: 3000,
      port: 3002,
      taken: [3000, 3001],
    })
  })

  it('wraps at 65535 to 1024', () => {
    expect(nextFreePort(new Set([65534, 65535]), 65534)).toEqual({
      from: 65534,
      port: 1024,
      taken: [65534, 65535],
    })
  })

  it('returns null when everything is taken', () => {
    const all = new Set<number>()
    for (let p = 1024; p <= 65535; p++) all.add(p)
    expect(nextFreePort(all, 3000).port).toBeNull()
  })

  it('lists every taken port up to the free one', () => {
    const used = new Set<number>()
    for (let p = 3000; p < 3100; p++) used.add(p)
    const r = nextFreePort(used, 3000)
    expect(r.port).toBe(3100)
    expect(r.taken).toHaveLength(100)
  })
})
