import type { DiagSummary } from '../../shared/diag-summary.ts'
import type { HistoryEntry, RunSnapshot, SpeedResult } from '../types.ts'
import { formatMbps, formatMs } from './format.ts'
import { scoreResult } from './score.ts'
import { EXT_ID } from './ipc.ts'

type Translate = (key: string, params?: Record<string, string | number>) => string

const DASH = '—'

/** Answer to `diagSummary`: the finished test on hand, else the latest saved one. */
export function speedSummary(input: {
  run: RunSnapshot | null
  history: readonly HistoryEntry[]
  t: Translate
  locale: string
}): DiagSummary {
  const { run, history, t, locale } = input
  const base = { toolId: EXT_ID, title: t('hub.title'), running: run?.status === 'running' }
  let result: SpeedResult | null = null
  let at: number | null = null
  if (run?.status === 'done') {
    result = run.result
    at = run.finishedAt
  } else if (history[0]) {
    result = history[0]
    at = history[0].at
  }
  if (!result) return { ...base, headline: null, score: null, grade: null, finishedAt: null }

  const mbps = (n: number | null) => (n === null ? DASH : formatMbps(n, locale))
  const score = scoreResult(result)
  return {
    ...base,
    headline: t('hub.headline', {
      down: mbps(result.downloadMbps),
      up: mbps(result.uploadMbps),
      ping: result.pingMs === null ? DASH : formatMs(result.pingMs, locale),
    }),
    score: score?.overall ?? null,
    grade: score?.grade ?? null,
    finishedAt: at,
  }
}
