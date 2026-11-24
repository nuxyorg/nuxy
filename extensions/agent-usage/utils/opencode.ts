import type { DayBucket, TokenTotals } from '../types.ts'
import { num } from './format.ts'
import { applyToHistory, todayFromHistory } from './history.ts'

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

/**
 * Per local calendar day since `since`. `time_created` is epoch ms in OpenCode's DB.
 */
export function opencodeHistorySql(since: number): string {
  if (!Number.isFinite(since)) throw new Error('invalid time')
  const t = Math.floor(since)
  const f = (path: string) => `coalesce(sum(json_extract(data, '$.${path}')), 0)`
  return [
    'SELECT',
    `strftime('%Y-%m-%d', time_created / 1000.0, 'unixepoch', 'localtime') AS day,`,
    `${f('tokens.input')} AS input,`,
    `${f('tokens.output')} AS output,`,
    `${f('tokens.cache.read')} AS cache_read,`,
    `${f('tokens.cache.write')} AS cache_write,`,
    `${f('cost')} AS cost,`,
    `count(*) AS requests`,
    'FROM message',
    `WHERE json_extract(data, '$.role') = 'assistant' AND time_created >= ${t}`,
    'GROUP BY day',
    'ORDER BY day',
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

/** Fills `history` from `opencodeHistorySql` JSON and returns today's totals. */
export function parseOpencodeHistory(
  stdout: string,
  history: DayBucket[],
  now: number
): TokenTotals {
  const text = stdout.trim()
  const rows = text ? (JSON.parse(text) as unknown) : []
  if (!Array.isArray(rows)) return todayFromHistory(history, now)
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object') continue
    const r = raw as Record<string, unknown>
    if (typeof r.day !== 'string') continue
    const bucket = history.find((d) => d.day === r.day)
    if (!bucket) continue
    applyToHistory(
      history,
      bucket.at + 1,
      {
        input: num(r.input),
        output: num(r.output),
        cacheRead: num(r.cache_read),
        cacheWrite: num(r.cache_write),
        costUsd: num(r.cost),
      },
      num(r.requests)
    )
  }
  return todayFromHistory(history, now)
}
