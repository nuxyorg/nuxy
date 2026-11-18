import type { TokenTotals } from '../types.ts'
import { num } from './format.ts'

/** Sum of assistant-message tokens and cost in OpenCode's database since `since` (epoch ms). */
export function opencodeTodaySql(since: number): string {
  if (!Number.isFinite(since)) throw new Error('invalid time')
  const t = Math.floor(since)
  const f = (path: string) => `coalesce(sum(json_extract(data, '$.${path}')), 0)`
  return [
    'SELECT',
    `${f('tokens.input')} AS input,`,
    `${f('tokens.output')} AS output,`,
    `${f('tokens.cache.read')} AS cache_read,`,
    `${f('tokens.cache.write')} AS cache_write,`,
    `${f('cost')} AS cost`,
    'FROM message',
    `WHERE json_extract(data, '$.role') = 'assistant' AND time_created >= ${t}`,
  ].join(' ')
}

/** Parses `sqlite3 -json` output of {@link opencodeTodaySql}. */
export function parseOpencodeRows(stdout: string): TokenTotals {
  const text = stdout.trim()
  const rows = text ? (JSON.parse(text) as unknown) : []
  const row = Array.isArray(rows) && rows[0] && typeof rows[0] === 'object' ? rows[0] : {}
  const r = row as Record<string, unknown>
  return {
    input: num(r.input),
    output: num(r.output),
    cacheRead: num(r.cache_read),
    cacheWrite: num(r.cache_write),
    costUsd: num(r.cost),
  }
}
