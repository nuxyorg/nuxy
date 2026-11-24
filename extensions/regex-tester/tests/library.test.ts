import { describe, it, expect } from 'vitest'
import { LIBRARY, entryQuery, entryText, filterLibrary } from '../utils/library.ts'
import { checkRedos } from '../utils/redos.ts'
import { parsePattern } from '../utils/tokenize.ts'
import { parseQuery } from '../utils/parse-query.ts'
import { t } from './helpers.ts'

const whole = (source: string, flags: string) =>
  new RegExp(`^(?:${source})$`, flags.replace(/[gy]/g, ''))

describe('pattern library', () => {
  it('has unique ids and covers every category', () => {
    const ids = LIBRARY.map((e) => e.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(new Set(LIBRARY.map((e) => e.category))).toEqual(
      new Set(['contact', 'network', 'time', 'code', 'local', 'files'])
    )
  })

  it.each(LIBRARY.map((e) => [e.id, e] as const))('%s matches its samples', (_id, e) => {
    expect(e.matches.length).toBeGreaterThan(0)
    expect(e.rejects.length).toBeGreaterThan(0)
    for (const s of e.matches) expect([s, whole(e.source, e.flags).test(s)]).toEqual([s, true])
    for (const s of e.rejects) expect([s, whole(e.source, e.flags).test(s)]).toEqual([s, false])
  })

  it.each(LIBRARY.map((e) => [e.id, e] as const))('%s passes the ReDoS check', (_id, e) => {
    expect(checkRedos(parsePattern(e.source, 'js').root, e.source, 'js').risky).toBe(false)
  })

  it('every entry has a localised name and limits', () => {
    for (const e of LIBRARY) {
      expect(t(`library.${e.id}.name`)).not.toBe(`library.${e.id}.name`)
      expect(t(`library.${e.id}.limits`)).not.toBe(`library.${e.id}.limits`)
    }
  })

  it('choosing an entry gives an omnibar query and a test text', () => {
    const e = LIBRARY.find((x) => x.id === 'uuid')!
    const q = parseQuery(entryQuery(e), { flags: 'gm', flavour: 'js' })
    expect(q.source).toBe(e.source)
    expect(entryText(e)).toBe([...e.matches, ...e.rejects].join('\n'))
  })

  it('filters by name and category', () => {
    expect(filterLibrary(LIBRARY, 'ipv', t).map((e) => e.id)).toEqual(['ipv4', 'ipv6'])
    expect(filterLibrary(LIBRARY, '', t)).toHaveLength(LIBRARY.length)
  })
})
