// cspell:words AAAANS colour Fdvcmxk Ijoxf JVBE NDEKTSV RRFFQ rwxr
import { describe, it, expect } from 'vitest'
import { detect, inlineAnswer, INLINE_THRESHOLD, KINDS } from '../utils/detect.ts'
import type { KindId } from '../types.ts'
import { ctx, jwt } from './helpers.ts'

const TOKEN = jwt(
  { alg: 'RS256', typ: 'JWT', kid: 'k1' },
  { sub: 'user_42', iat: 1795000000, exp: 1795300000 }
)

/** input → the kind that must rank first. */
const TABLE: Array<[string, KindId]> = [
  // JSON
  ['{"a":1}', 'json'],
  ['[1,2,3]', 'json'],
  ['{"data":{"items":[{"id":1},{"id":2}]}}', 'json'],
  ['  {"a": "b"}  ', 'json'],
  ['[]', 'json'],
  ['{"a":1', 'json'],
  ['{"users":[{"email":"a@b.c"}]} | .users[].email', 'json'],
  ['{"a":[1,2]} | length', 'json'],
  // JWT
  [TOKEN, 'jwt'],
  [jwt({ alg: 'none' }, { sub: 'x' }, ''), 'jwt'],
  [jwt({ alg: 'HS256' }, { name: 'Ada' }), 'jwt'],
  // Base64
  ['aGVsbG8gd29ybGQ=', 'base64'],
  ['SGVsbG8sIFdvcmxkIQ', 'base64'],
  ['8J+YgA==', 'base64'],
  ['eyJhIjoxfQ==', 'base64'],
  ['iVBORw0KGgoAAAANSUhEUg==', 'base64'],
  ['JVBERi0xLjQK', 'base64'],
  // URL
  ['https://example.com/a?b=1#c', 'url'],
  ['http://user@localhost:8080/path', 'url'],
  ['ftp://files.example.org/x.txt', 'url'],
  ['hello%20world%21', 'url'],
  ['a=1&b=2', 'url'],
  ['q=nuxy+launcher&page=2&lang=en', 'url'],
  // Unix time
  ['1795469312', 'unix'],
  ['1234567890', 'unix'],
  ['1795469312123', 'unix'],
  ['946684800', 'unix'],
  // Date
  ['2026-11-24', 'date'],
  ['2026-11-24 10:15', 'date'],
  ['2026-11-24T10:15:00Z', 'date'],
  ['2026-11-24T10:15:00.123+03:00', 'date'],
  ['Tue, 24 Nov 2026 10:15:00 +0000', 'date'],
  // Duration
  ['PT1H30M', 'duration'],
  ['P1DT2H', 'duration'],
  ['90m', 'duration'],
  ['5400s', 'duration'],
  ['1h30m', 'duration'],
  ['1:30:00', 'duration'],
  // Number
  ['0x1F4', 'number'],
  ['0b1010', 'number'],
  ['0o755', 'number'],
  ['1048576', 'number'],
  ['42', 'number'],
  // UUID / ULID
  ['550e8400-e29b-41d4-a716-446655440000', 'uuid'],
  ['01936b2e-1e85-7000-8000-000000000000', 'uuid'],
  ['01ARZ3NDEKTSV4RRFFQ69G5FAV', 'uuid'],
  ['00000000-0000-0000-0000-000000000000', 'uuid'],
  // Cron
  ['*/15 9-17 * * 1-5', 'cron'],
  ['0 3 * * 1', 'cron'],
  ['@daily', 'cron'],
  ['0 0 31 2 *', 'cron'],
  ['0 */5 * * * *', 'cron'],
  ['0 9 * * MON-FRI', 'cron'],
  // CIDR / IP
  ['10.20.0.0/22', 'cidr'],
  ['192.168.1.10/32', 'cidr'],
  ['2001:db8::/48', 'cidr'],
  ['8.8.8.8', 'cidr'],
  ['::1', 'cidr'],
  ['10.20.0.0/22 10.20.3.7', 'cidr'],
  // chmod
  ['755', 'chmod'],
  ['644', 'chmod'],
  ['rwxr-xr-x', 'chmod'],
  ['-rw-r--r--', 'chmod'],
  ['u+x', 'chmod'],
  ['go-w', 'chmod'],
  // HTTP status
  ['404', 'http'],
  ['HTTP 418', 'http'],
  ['HTTP/1.1 503', 'http'],
  ['500', 'http'],
  // Hex colour
  ['#ff8800', 'color'],
  ['#f80', 'color'],
  // Text fallback
  ['hello world', 'text'],
  ['test', 'text'],
  ['Hello, World!', 'text'],
  ['some_variable_name', 'text'],
]

describe('detect', () => {
  it('covers at least 60 inputs', () => {
    expect(TABLE.length).toBeGreaterThanOrEqual(60)
  })

  it.each(TABLE)('%s ranks %s first', (input, kind) => {
    expect(detect(input)[0].kind).toBe(kind)
  })

  it('orders by score and always keeps text as a fallback', () => {
    const list = detect('{"a":1}')
    for (let i = 1; i < list.length; i++)
      expect(list[i - 1].score).toBeGreaterThanOrEqual(list[i].score)
    expect(list.at(-1)).toEqual({ kind: 'text', score: 0.1 })
  })

  it('answers the empty query with generate', () => {
    expect(detect('')).toEqual([{ kind: 'generate', score: 1 }])
    expect(detect('   ')).toEqual([{ kind: 'generate', score: 1 }])
  })

  it('scores JSON 0.99, JWT 0.98, Unix time 0.9 and text 0.1', () => {
    const score = (input: string, kind: KindId) => detect(input).find((d) => d.kind === kind)?.score
    expect(score('{"a":1}', 'json')).toBe(0.99)
    expect(score(TOKEN, 'jwt')).toBe(0.98)
    expect(score('1795469312', 'unix')).toBe(0.9)
    expect(score('anything', 'text')).toBe(0.1)
  })

  it('trap: 1234567890 is a number and a Unix time; time ranks first', () => {
    const kinds = detect('1234567890').map((d) => d.kind)
    expect(kinds[0]).toBe('unix')
    expect(kinds).toContain('number')
  })

  it('trap: "test" is valid Base64 alphabet but ranks low', () => {
    const b = detect('test').find((d) => d.kind === 'base64')
    expect(b?.score ?? 0).toBeLessThan(0.5)
  })

  it('MTIz shows both a Base64 and a text section', () => {
    const kinds = detect('MTIz').map((d) => d.kind)
    expect(kinds).toContain('base64')
    expect(kinds).toContain('text')
    expect(detect('MTIz').find((d) => d.kind === 'base64')?.score).toBe(0.3)
  })

  it('trap: invalid JSON is still recognised as (broken) JSON', () => {
    const d = detect('{"a":1')
    expect(d[0].kind).toBe('json')
    expect(d[0].score).toBeLessThan(INLINE_THRESHOLD)
  })

  it('ignores Unix times outside 1970–2100', () => {
    expect(detect('9999999999').find((d) => d.kind === 'unix')).toBeUndefined()
  })

  it('every kind has a unique id', () => {
    const ids = KINDS.map((k) => k.kind)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('runs in under 5 ms for typical input', () => {
    const inputs = TABLE.map(([i]) => i)
    const start = performance.now()
    for (let r = 0; r < 5; r++) for (const i of inputs) detect(i)
    expect((performance.now() - start) / (inputs.length * 5)).toBeLessThan(5)
  })
})

describe('inlineAnswer', () => {
  const c = ctx()

  it('answers high-confidence kinds', () => {
    expect(inlineAnswer('0x1F4', c)).toEqual({ kind: 'number', score: 0.95, title: '500' })
    expect(inlineAnswer('10.20.0.0/22', c)?.title).toBe('10.20.0.0 – 10.20.3.255 · 1022 hosts')
    expect(inlineAnswer('*/15 9-17 * * 1-5', c)?.title).toBe(
      'Every 15 minutes, 09:00–17:59, Monday to Friday'
    )
    expect(inlineAnswer(TOKEN, c)?.title).toMatch(/^JWT · RS256 · sub user_42 · expired /)
    expect(inlineAnswer('1795469312', c)?.kind).toBe('unix')
  })

  it('never answers low-confidence kinds', () => {
    for (const input of ['MTIz', 'hello world', '42', '{"a":1', 'test', 'a=1&b=2', '755'])
      expect(inlineAnswer(input, c)).toBeNull()
  })

  it('does not answer kinds without an inline conversion', () => {
    expect(inlineAnswer('{"a":1}', c)).toBeNull()
    expect(inlineAnswer('https://example.com', c)).toBeNull()
  })
})
