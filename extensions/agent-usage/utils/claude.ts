import type { DayBucket, TokenTotals, UsageWindow } from '../types.ts'
import { clampPercent, emptyTotals, num } from './format.ts'
import { applyToHistory, todayFromHistory } from './history.ts'

export const CLAUDE_USAGE_URL = 'https://api.anthropic.com/api/oauth/usage'

type Obj = Record<string, unknown>

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

function parseTime(v: unknown): number | null {
  if (typeof v !== 'string') return null
  const t = Date.parse(v)
  return Number.isFinite(t) ? t : null
}

/** Windows from the `api/oauth/usage` response (same endpoint Claude Code's `/usage` reads). */
export function parseClaudeLimits(data: unknown): UsageWindow[] {
  if (!isObj(data)) return []
  const out: UsageWindow[] = []
  const fixed: [string, UsageWindow['kind'], number][] = [
    ['five_hour', 'session', 300],
    ['seven_day', 'weekly', 10_080],
  ]
  for (const [key, kind, minutes] of fixed) {
    const w = data[key]
    if (!isObj(w)) continue
    out.push({
      id: key,
      kind,
      label: null,
      windowMinutes: minutes,
      usedPercent: clampPercent(w.utilization),
      resetsAt: parseTime(w.resets_at),
    })
  }
  const limits = Array.isArray(data.limits) ? data.limits : []
  for (const lim of limits) {
    if (!isObj(lim) || lim.kind !== 'weekly_scoped') continue
    const scope = isObj(lim.scope) ? lim.scope : {}
    const model = isObj(scope.model) ? scope.model : {}
    const name = typeof model.display_name === 'string' ? model.display_name : '?'
    out.push({
      id: `weekly:${name}`,
      kind: 'weekly',
      label: name,
      windowMinutes: 10_080,
      usedPercent: clampPercent(lim.percent),
      resetsAt: parseTime(lim.resets_at),
    })
  }
  return out
}

function walkClaudeMessages(
  texts: string[],
  since: number,
  onMsg: (at: number, usage: Obj) => void
): void {
  const seen = new Set<string>()
  for (const text of texts) {
    for (const raw of text.split('\n')) {
      if (!raw.includes('"usage"')) continue
      let entry: unknown
      try {
        entry = JSON.parse(raw)
      } catch {
        continue
      }
      if (!isObj(entry) || entry.type !== 'assistant' || !isObj(entry.message)) continue
      const at = parseTime(entry.timestamp)
      if (at === null || at < since) continue
      const msg = entry.message
      const usage = msg.usage
      if (!isObj(usage)) continue
      const id = typeof msg.id === 'string' ? msg.id : null
      if (id) {
        if (seen.has(id)) continue
        seen.add(id)
      }
      onMsg(at, usage)
    }
  }
}

function usageDelta(usage: Obj): TokenTotals {
  return {
    input: num(usage.input_tokens),
    output: num(usage.output_tokens),
    cacheRead: num(usage.cache_read_input_tokens),
    cacheWrite: num(usage.cache_creation_input_tokens),
    costUsd: null,
  }
}

/**
 * Token usage of assistant messages at or after `since`, from Claude Code
 * transcript files (`~/.claude/projects/**.jsonl`). A message is written once
 * per streamed block, so each message id counts once.
 */
export function sumClaudeTokens(texts: string[], since: number): TokenTotals {
  const totals = emptyTotals()
  walkClaudeMessages(texts, since, (_at, usage) => {
    const d = usageDelta(usage)
    totals.input += d.input
    totals.output += d.output
    totals.cacheRead += d.cacheRead
    totals.cacheWrite += d.cacheWrite
  })
  return totals
}

/**
 * Fills `history` from the same transcripts as {@link sumClaudeTokens}.
 * Returns today's totals from the matching bucket.
 */
export function bucketClaudeTokens(
  texts: string[],
  history: DayBucket[],
  since: number,
  now: number
): TokenTotals {
  walkClaudeMessages(texts, since, (at, usage) => {
    applyToHistory(history, at, usageDelta(usage), 1)
  })
  return todayFromHistory(history, now)
}
