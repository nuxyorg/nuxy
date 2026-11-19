import type { DbHandle } from '@nuxyorg/core'
import type { DbRow } from './types.ts'

/**
 * Rows per scan step. On a 5M-row index one step takes well under 100 ms, so a
 * newer search never waits long behind a stale one.
 */
export const REGEX_SCAN_CHUNK = 100_000

/** Registers `REGEXP` (case-insensitive) for `path REGEXP ?`, compiling each pattern once. */
export function registerRegexFunction(db: DbHandle): void {
  let lastPattern: string | null = null
  let lastRegex: RegExp | null = null
  // Named params, not rest args: node:sqlite takes the SQL arity from fn.length,
  // and `path REGEXP ?` calls REGEXP(pattern, path) with two arguments.
  db.function('REGEXP', (pattern: unknown, text: unknown): unknown => {
    if (typeof pattern !== 'string' || typeof text !== 'string') return 0
    if (pattern !== lastPattern) {
      try {
        lastRegex = new RegExp(pattern, 'i')
      } catch {
        lastRegex = null
      }
      lastPattern = pattern
    }
    return lastRegex?.test(text) ? 1 : 0
  })
}

const yieldToEventLoop = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

/**
 * Regex search over the index without blocking the worker for the whole scan.
 *
 * A regex can't use the FTS index, so every row is tested. Doing that in one
 * statement takes seconds on a large index, and searches typed meanwhile pile up
 * behind it. Instead this walks the FTS4 content table (`angry_table_content`,
 * docid = rowid, columns `c0directory`/`c1path`) in docid ranges and returns to
 * the event loop between ranges, so a newer search can arrive and `isStale`
 * can end this one early.
 *
 * Returns null when abandoned as stale.
 */
export async function regexScan(
  db: DbHandle,
  pattern: string,
  limit: number,
  isStale: () => boolean,
  chunkSize = REGEX_SCAN_CHUNK
): Promise<DbRow[] | null> {
  const bounds = db
    .prepare('SELECT min(docid) AS lo, max(docid) AS hi FROM angry_table_content')
    .get()
  const lo = Number(bounds?.lo)
  const hi = Number(bounds?.hi)
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return []

  const stmt = db.prepare(
    `SELECT c1path AS path, c0directory AS directory FROM angry_table_content
     WHERE docid BETWEEN ? AND ? AND c1path REGEXP ? LIMIT ?`
  )
  const rows: DbRow[] = []
  for (let start = lo; start <= hi && rows.length < limit; start += chunkSize) {
    const chunk = stmt.all(start, start + chunkSize - 1, pattern, limit - rows.length)
    rows.push(...(chunk as unknown as DbRow[]))
    if (rows.length >= limit) break
    await yieldToEventLoop()
    if (isStale()) return null
  }
  return rows
}
