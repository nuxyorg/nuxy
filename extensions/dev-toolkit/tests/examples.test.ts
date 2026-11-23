// cspell:words rwxr
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { detect, inlineAnswer } from '../utils/detect.ts'
import type { KindId } from '../types.ts'
import { ctx, jwt } from './helpers.ts'

const README = readFileSync(fileURLToPath(new URL('../README.md', import.meta.url)), 'utf8')

const TOKEN = jwt({ alg: 'RS256', kid: 'k1' }, { sub: 'user_42', exp: 1795300000 })
const API = '{"data":{"items":[{"id":1},{"id":2}]},"ok":true}'

/** [sample as written in the README, input to detect, expected first kind]. */
const SAMPLES: Array<[string, string, KindId]> = [
  // Provider table
  ['`1795469312`', '1795469312', 'unix'],
  ['`eyJhbGciOi…` (a JWT)', TOKEN, 'jwt'],
  ['`*/15 9-17 * * 1-5`', '*/15 9-17 * * 1-5', 'cron'],
  ['`10.20.0.0/22`', '10.20.0.0/22', 'cidr'],
  ['`0x1F4`', '0x1F4', 'number'],
  // "Detected when" column
  ['`PT1H30M`', 'PT1H30M', 'duration'],
  ['`90m`', '90m', 'duration'],
  ['`5400s`', '5400s', 'duration'],
  ['`1:30:00`', '1:30:00', 'duration'],
  ['`755`', '755', 'chmod'],
  ['`rwxr-xr-x`', 'rwxr-xr-x', 'chmod'],
  ['`u+x`', 'u+x', 'chmod'],
  ['`404`', '404', 'http'],
  ['`HTTP 418`', 'HTTP 418', 'http'],
  ['`#ff8800`', '#ff8800', 'color'],
  ['`2026-11-24 10:15`', '2026-11-24 10:15', 'date'],
  ['`1048576`', '1048576', 'number'],
  // Detection traps and ambiguous input
  ['`1234567890` is both a number and a Unix time', '1234567890', 'unix'],
  ['`test` is valid Base64', 'test', 'text'],
  ['`{"a":1` is invalid JSON', '{"a":1', 'json'],
  ['`MTIz`', 'MTIz', 'base64'],
  // Examples 1–4
  ['paste an access token', TOKEN, 'jwt'],
  ['paste a one-line API response', API, 'json'],
  ['`| .data.items[].id`', `${API} | .data.items[].id`, 'json'],
  ['`0 3 * * 1`', '0 3 * * 1', 'cron'],
  ['empty query', '', 'generate'],
  // JSON path query section
  ['`| .data.items[0].name`', '{"data":{"items":[{"name":"x"}]}} | .data.items[0].name', 'json'],
  ['`| .users[].email`', '{"users":[{"email":"a@b.c"}]} | .users[].email', 'json'],
  ['`| keys`', '{"a":1} | keys', 'json'],
  ['`| length`', '[1,2] | length', 'json'],
]

describe('README samples', () => {
  it.each(SAMPLES)('%s ranks first as expected', (sample, input, kind) => {
    expect(README).toContain(sample)
    expect(detect(input)[0].kind).toBe(kind)
  })

  it('the provider table answers inline', () => {
    const c = ctx()
    for (const [, input, kind] of SAMPLES.slice(0, 5)) {
      expect(inlineAnswer(input, c)?.kind).toBe(kind)
    }
    expect(inlineAnswer('0x1F4', c)?.title).toBe('500')
    expect(inlineAnswer('10.20.0.0/22', c)?.title).toBe('10.20.0.0 – 10.20.3.255 · 1022 hosts')
    expect(inlineAnswer('*/15 9-17 * * 1-5', c)?.title).toBe(
      'Every 15 minutes, 09:00–17:59, Monday to Friday'
    )
    expect(inlineAnswer(TOKEN, c)?.title).toBe('JWT · RS256 · sub user_42 · expired 2 days ago')
  })
})
