export type AgentId = 'claude' | 'codex' | 'opencode'

/** session = 5 h, weekly = 7 d, monthly = 30 d, other = any other length. */
export type WindowKind = 'session' | 'weekly' | 'monthly' | 'other'

export interface UsageWindow {
  id: string
  kind: WindowKind
  /** Model name for a model-scoped limit (e.g. "Fable"). */
  label: string | null
  windowMinutes: number | null
  /** 0–100, share of the plan limit used. */
  usedPercent: number
  /** Epoch ms, or null when unknown. */
  resetsAt: number | null
}

export interface TokenTotals {
  /** Uncached input tokens. */
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  /** USD, when the agent records it. */
  costUsd: number | null
}

export type AgentError = 'notLoggedIn' | 'tokenExpired' | 'requestFailed' | 'unreadable'

export interface AgentUsage {
  id: AgentId
  /** Plan or account type as the agent reports it ("pro", "plus", "free"). */
  plan: string | null
  windows: UsageWindow[]
  /** Tokens used since local midnight, or null when unavailable. */
  today: TokenTotals | null
  /** When the limits were observed: now for live data, the log time for snapshots. */
  limitsAt: number | null
  error: AgentError | null
}

export interface UsagePayload {
  /** Skip the backend cache. */
  force?: boolean
}

export interface UsageResult {
  agents: AgentUsage[]
  checkedAt: number
}
