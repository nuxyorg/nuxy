import { describe, it, expect } from 'vitest'
import { opencodeTodaySql, parseOpencodeRows } from '../utils/opencode.ts'

describe('opencodeTodaySql', () => {
  it('filters assistant messages from the given time', () => {
    const sql = opencodeTodaySql(1_781_200_000_000)
    expect(sql).toContain("'$.role') = 'assistant'")
    expect(sql).toContain('time_created >= 1781200000000')
  })

  it('only ever embeds an integer', () => {
    expect(opencodeTodaySql(12.7)).toContain('time_created >= 12')
    expect(() => opencodeTodaySql(Number.NaN)).toThrow()
  })
})

describe('parseOpencodeRows', () => {
  it('reads the sqlite3 -json output', () => {
    const out = JSON.stringify([
      { input: 120, output: 30, cache_read: 1000, cache_write: 5, cost: 0.0123 },
    ])
    expect(parseOpencodeRows(out)).toEqual({
      input: 120,
      output: 30,
      cacheRead: 1000,
      cacheWrite: 5,
      costUsd: 0.0123,
    })
  })

  it('treats empty output (no rows) and nulls as zero', () => {
    const zero = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0 }
    expect(parseOpencodeRows('')).toEqual(zero)
    expect(parseOpencodeRows('[{"input":null,"cost":null}]')).toEqual(zero)
  })

  it('throws on output that is not JSON', () => {
    expect(() => parseOpencodeRows('Error: no such table')).toThrow()
  })
})
