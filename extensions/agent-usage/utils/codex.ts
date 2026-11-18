import type { TokenTotals, UsageWindow } from '../types.ts'
import { clampPercent, num, windowKind } from './format.ts'

type Obj = Record<string, unknown>

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

export interface CodexSession {
  /** Cumulative tokens of the session (its last `token_count`). */
  totals: TokenTotals | null
  /** Last `rate_limits` the session saw, as Codex wrote it. */
  rateLimits: Obj | null
  limitsAt: number | null
}

/** Reads a Codex rollout file (`~/.codex/sessions/yyyy/mm/dd/rollout-*.jsonl`). */
export function parseCodexSession(text: string): CodexSession {
  const result: CodexSession = { totals: null, rateLimits: null, limitsAt: null }
  const lines = text.split('\n')
  for (let i = lines.length - 1; i >= 0; i--) {
    if (result.totals && result.rateLimits) break
    const raw = lines[i]
    if (!raw.includes('"token_count"')) continue
    let entry: unknown
    try {
      entry = JSON.parse(raw)
    } catch {
      continue
    }
    if (!isObj(entry) || !isObj(entry.payload) || entry.payload.type !== 'token_count') continue
    const payload = entry.payload
    if (!result.totals && isObj(payload.info) && isObj(payload.info.total_token_usage)) {
      const u = payload.info.total_token_usage
      const cached = num(u.cached_input_tokens)
      result.totals = {
        input: Math.max(0, num(u.input_tokens) - cached),
        output: num(u.output_tokens),
        cacheRead: cached,
        cacheWrite: num(u.cache_write_input_tokens),
        costUsd: null,
      }
    }
    if (!result.rateLimits && isObj(payload.rate_limits)) {
      result.rateLimits = payload.rate_limits
      const at = typeof entry.timestamp === 'string' ? Date.parse(entry.timestamp) : NaN
      result.limitsAt = Number.isFinite(at) ? at : null
    }
  }
  return result
}

/**
 * Windows from a Codex `rate_limits` snapshot. A window whose reset time has
 * passed since the snapshot is reported empty.
 */
export function codexWindows(rateLimits: unknown, now: number): UsageWindow[] {
  if (!isObj(rateLimits)) return []
  const out: UsageWindow[] = []
  for (const id of ['primary', 'secondary'] as const) {
    const w = rateLimits[id]
    if (!isObj(w) || typeof w.used_percent !== 'number') continue
    const minutes = typeof w.window_minutes === 'number' ? w.window_minutes : null
    const resetsAt = typeof w.resets_at === 'number' ? w.resets_at * 1000 : null
    const expired = resetsAt !== null && resetsAt <= now
    out.push({
      id,
      kind: windowKind(minutes),
      label: null,
      windowMinutes: minutes,
      usedPercent: expired ? 0 : clampPercent(w.used_percent),
      resetsAt: expired ? null : resetsAt,
    })
  }
  return out
}
