import { describe, it, expect } from 'vitest'
import { jwtKind } from '../utils/kinds/jwt.ts'
import { NOW, find, ids, jwt, value } from './helpers.ts'

const S = NOW / 1000
const TOKEN = jwt(
  { alg: 'RS256', typ: 'JWT', kid: 'key-1' },
  { sub: 'user_42', iat: S - 3 * 86400, exp: S - 2 * 86400 - 600 }
)

describe('jwt kind', () => {
  it('scores 0.98 when the header decodes and has alg', () => {
    expect(jwtKind.detect(TOKEN)).toBe(0.98)
    expect(jwtKind.detect(jwt({ typ: 'JWT' }, { a: 1 }))).toBe(0)
    expect(jwtKind.detect('aaa.bbb.ccc')).toBe(0)
    expect(jwtKind.detect('a.b')).toBe(0)
    expect(jwtKind.detect('{"a":1}')).toBe(0)
  })

  it('shows a summary, header, payload, dates and the unverified warning', () => {
    expect(ids(jwtKind, TOKEN)).toEqual(['summary', 'header', 'payload', 'iat', 'exp', 'signature'])
  })

  it('summary is the inline answer', async () => {
    const c = find(jwtKind, TOKEN, 'summary')
    expect(c.inline).toBe(true)
    expect(await c.run()).toBe('JWT · RS256 · sub user_42 · expired 2 days ago')
  })

  it('decodes header and payload as pretty JSON', async () => {
    expect(await value(jwtKind, TOKEN, 'header')).toBe(
      '{\n  "alg": "RS256",\n  "typ": "JWT",\n  "kid": "key-1"\n}'
    )
    expect(JSON.parse(await value(jwtKind, TOKEN, 'payload')).sub).toBe('user_42')
    expect(find(jwtKind, TOKEN, 'payload').language).toBe('json')
  })

  it('shows iat / exp as dates with relative times', async () => {
    expect(await value(jwtKind, TOKEN, 'exp')).toMatch(
      /^2026-11-2\d \d\d:\d\d:\d\d · expired 2 days ago$/
    )
    expect(await value(jwtKind, TOKEN, 'iat')).toMatch(/ · since 3 days ago$/)
    const future = jwt({ alg: 'HS256' }, { exp: S + 3 * 3600, nbf: S + 3600 })
    expect(await value(jwtKind, future, 'exp')).toMatch(/expires in 3 hours$/)
    expect(await value(jwtKind, future, 'nbf')).toMatch(/valid in 1 hour$/)
  })

  it('always warns that the signature is not verified', () => {
    const c = find(jwtKind, TOKEN, 'signature')
    expect(c.tone).toBe('warning')
    expect(c.label).toBe('Signature not verified')
  })

  it('flags alg: none (with an empty signature) as an error', async () => {
    const none = jwt({ alg: 'none' }, { sub: 'x', exp: S - 60 }, '')
    expect(jwtKind.detect(none)).toBe(0.98)
    const c = find(jwtKind, none, 'algNone')
    expect(c.tone).toBe('error')
    expect(await value(jwtKind, none, 'summary')).toBe('JWT · none · sub x · expired 1 minute ago')
  })

  it('a summary without sub or exp stays short', async () => {
    expect(await value(jwtKind, jwt({ alg: 'HS256' }, { name: 'Ada' }), 'summary')).toBe(
      'JWT · HS256'
    )
  })
})
