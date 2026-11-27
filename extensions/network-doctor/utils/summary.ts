import type { DiagSummary } from '../../shared/diag-summary.ts'
import type { HistoryEntry, RunSnapshot, Verdict } from '../types.ts'
import { EXT_ID } from './ipc.ts'

export type Translate = (key: string, params?: Record<string, string | number>) => string

/** The public resolver the DNS comparison uses when the run did not record one. */
const DEFAULT_PUBLIC_DNS = '1.1.1.1'

/** The verdict in one sentence; shared by the tool view and the hub summary. */
export function verdictSentence(
  t: Translate,
  rule: Verdict['rule'],
  params: Verdict['params'],
  dnsServer?: string | null
): string {
  if (rule === 'dnsSlow') {
    if (params.public === undefined) return t('verdict.dnsSlowAlone', params)
    return t('verdict.dnsSlow', { ...params, server: dnsServer ?? DEFAULT_PUBLIC_DNS })
  }
  if (rule === 'someFailed') {
    return t('verdict.someFailed', { check: t(`check.${String(params.check)}`) })
  }
  return t(`verdict.${rule}`, params)
}

/** Answer to `diagSummary`: the finished run on hand, else the latest saved one. */
export function networkSummary(input: {
  run: RunSnapshot | null
  history: readonly HistoryEntry[]
  t: Translate
}): DiagSummary {
  const { run, history, t } = input
  const base = {
    toolId: EXT_ID,
    title: t('hub.title'),
    running: run?.status === 'running',
  }
  if (run?.status === 'done' && run.verdict && run.score) {
    const server = run.results.find((r) => r.id === 'dnsPublic')?.details.server
    return {
      ...base,
      headline: verdictSentence(
        t,
        run.verdict.rule,
        run.verdict.params,
        typeof server === 'string' ? server : null
      ),
      score: run.score.overall,
      grade: run.score.grade,
      finishedAt: run.finishedAt,
    }
  }
  const last = history[0]
  if (last) {
    return {
      ...base,
      headline: verdictSentence(t, last.rule, last.params),
      score: last.score.overall,
      grade: last.score.grade,
      finishedAt: last.at,
    }
  }
  return { ...base, headline: null, score: null, grade: null, finishedAt: null }
}
