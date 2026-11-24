import type { TranslateFn } from '@nuxyorg/extension-sdk'
import type { AgentId, AgentUsage, TokenTotals, UsageWindow } from '../types.ts'
import { formatDuration, formatTokens } from './format.ts'
import { historySeries, tokenSum } from './history.ts'

/** Product names are not translated. */
const NAMES: Record<AgentId, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  cursor: 'Cursor',
  opencode: 'OpenCode',
}

/** Agents that never report plan limits. */
const NO_LIMITS: ReadonlySet<AgentId> = new Set(['opencode'])

/**
 * How many plan-limit bars the detail panel always reserves.
 * Cursor shows 3; Claude/Codex show fewer — padding keeps the layout from jumping.
 */
export const LIMIT_BAR_SLOTS = 3

/** Limits observed this long ago still count as live. */
const LIVE_MS = 5 * 60_000

/** First {@link LIMIT_BAR_SLOTS} windows, padded with `null` so the UI stays a fixed height. */
export function limitBarSlots(windows: UsageWindow[]): (UsageWindow | null)[] {
  const shown: (UsageWindow | null)[] = windows.slice(0, LIMIT_BAR_SLOTS)
  while (shown.length < LIMIT_BAR_SLOTS) shown.push(null)
  return shown
}

export function agentName(id: AgentId): string {
  return NAMES[id]
}

export function windowLabel(w: UsageWindow, t: TranslateFn): string {
  if (w.kind === 'weekly' && w.label) return t('window.weeklyModel', { model: w.label })
  // Product terms (Auto / API) — not translated, same as agent names.
  if (w.label) return w.label
  if (w.kind === 'other') {
    const hours = Math.round(((w.windowMinutes ?? 0) / 60) * 10) / 10
    return t('window.other', { hours })
  }
  return t(`window.${w.kind}`)
}

export function resetText(w: UsageWindow, now: number, t: TranslateFn): string {
  return w.resetsAt === null ? '' : t('window.resetsIn', { time: formatDuration(w.resetsAt - now) })
}

export function peakWindow(agent: AgentUsage): UsageWindow | null {
  let peak: UsageWindow | null = null
  for (const w of agent.windows) if (!peak || w.usedPercent > peak.usedPercent) peak = w
  return peak
}

/** Agents report plans in lower case ("pro", "free"). */
export function planName(plan: string | null): string {
  return plan ? plan.charAt(0).toUpperCase() + plan.slice(1) : ''
}

/** "5-hour session · 70% used · resets in 18m" — one readable line above the bar. */
export function windowTitle(w: UsageWindow, now: number, t: TranslateFn): string {
  const parts = [windowLabel(w, t), t('window.used', { percent: Math.round(w.usedPercent) })]
  const reset = resetText(w, now, t)
  if (reset) parts.push(reset)
  return parts.join(' · ')
}

function formatTotalsLine(d: TokenTotals, t: TranslateFn): string {
  const parts = [t('history.tokens', { count: formatTokens(tokenSum(d)) })]
  if (d.costUsd !== null) parts.push(`$${d.costUsd.toFixed(2)}`)
  return parts.join(' · ')
}

/** One line under the agent's name in the list. */
export function agentMeta(agent: AgentUsage, t: TranslateFn): string {
  const parts: string[] = []
  if (agent.plan) parts.push(planName(agent.plan))
  const peak = peakWindow(agent)
  if (peak)
    parts.push(
      `${windowLabel(peak, t)} ${t('window.percent', { percent: Math.round(peak.usedPercent) })}`
    )
  else if (agent.error) parts.push(t(`error.${agent.error}`))
  else if (agent.today)
    parts.push(t('today.tokens', { count: formatTokens(tokenSum(agent.today)) }))
  return parts.join(' · ')
}

export function todayRows(agent: AgentUsage, t: TranslateFn): { label: string; value: string }[] {
  const d = agent.today
  if (!d) return []
  const rows = [
    { label: t('today.input'), value: formatTokens(d.input) },
    { label: t('today.output'), value: formatTokens(d.output) },
    { label: t('today.cacheRead'), value: formatTokens(d.cacheRead) },
    { label: t('today.cacheWrite'), value: formatTokens(d.cacheWrite) },
  ]
  if (d.costUsd !== null) rows.push({ label: t('today.cost'), value: `$${d.costUsd.toFixed(2)}` })
  return rows
}

/** Sparkline values for the history window (total tokens / day). */
export function agentHistorySeries(agent: AgentUsage): number[] {
  return historySeries(agent.history ?? [])
}

/** One row per day that had any usage (newest first). */
export function historyRows(agent: AgentUsage, t: TranslateFn): { label: string; value: string }[] {
  const days = [...(agent.history ?? [])].reverse().filter((d) => tokenSum(d.totals) > 0)
  return days.map((d) => ({
    label: d.day,
    value:
      d.requests && d.requests > 0
        ? `${formatTotalsLine(d.totals, t)} · ${t('history.requests', { count: d.requests })}`
        : formatTotalsLine(d.totals, t),
  }))
}

/** Per-model spend rows (already sorted by the backend). */
export function modelRows(agent: AgentUsage, t: TranslateFn): { label: string; value: string }[] {
  return (agent.models ?? []).map((m) => ({
    label: m.model,
    value:
      m.requests && m.requests > 0
        ? `${formatTotalsLine(m.totals, t)} · ${t('history.requests', { count: m.requests })}`
        : formatTotalsLine(m.totals, t),
  }))
}

export function historySummary(agent: AgentUsage, t: TranslateFn): string {
  const series = agentHistorySeries(agent)
  const total = series.reduce((a, b) => a + b, 0)
  if (total <= 0) return t('history.none')
  return t('history.tokens', { count: formatTokens(total) })
}

/** Where the limits come from: live, an older snapshot, or why there are none. */
export function statusText(agent: AgentUsage, now: number, t: TranslateFn): string {
  if (agent.error) return ''
  if (NO_LIMITS.has(agent.id)) return t('status.noLimits')
  if (agent.limitsAt === null || agent.windows.length === 0) return t('status.noSnapshot')
  const age = now - agent.limitsAt
  return age < LIVE_MS ? t('status.live') : t('status.snapshot', { time: formatDuration(age) })
}
