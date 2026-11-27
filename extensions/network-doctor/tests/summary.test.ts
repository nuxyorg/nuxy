import { describe, it, expect } from 'vitest'
import { networkSummary, verdictSentence, type Translate } from '../utils/summary.ts'
import type { HistoryEntry, RunSnapshot } from '../types.ts'
import { EXT_ID } from '../utils/ipc.ts'
import { healthyResults, patch } from './helpers.ts'

/** Echoes the key and its params, so the tests see which text was picked. */
const t: Translate = (key, params) =>
  params && Object.keys(params).length ? `${key} ${JSON.stringify(params)}` : key

const run = (over: Partial<RunSnapshot> = {}): RunSnapshot => ({
  status: 'done',
  results: healthyResults(),
  verdict: { rule: 'healthy', params: {} },
  score: { overall: 91, grade: 'great' },
  startedAt: 100,
  finishedAt: 200,
  error: null,
  ...over,
})

const entry = (over: Partial<HistoryEntry> = {}): HistoryEntry => ({
  at: 50,
  score: { overall: 40, grade: 'poor' },
  rule: 'gatewayLoss',
  params: { loss: 30 },
  ...over,
})

describe('verdictSentence', () => {
  it('uses the rule key with its params', () => {
    expect(verdictSentence(t, 'gatewayLoss', { loss: 30 })).toBe('verdict.gatewayLoss {"loss":30}')
  })

  it('names the public DNS server for a slow system DNS, or uses the alone text', () => {
    expect(verdictSentence(t, 'dnsSlow', { system: 400, public: 20 }, '9.9.9.9')).toBe(
      'verdict.dnsSlow {"system":400,"public":20,"server":"9.9.9.9"}'
    )
    expect(verdictSentence(t, 'dnsSlow', { system: 400, public: 20 })).toContain('"1.1.1.1"')
    expect(verdictSentence(t, 'dnsSlow', { system: 400 })).toBe(
      'verdict.dnsSlowAlone {"system":400}'
    )
  })

  it('names the failed check', () => {
    expect(verdictSentence(t, 'someFailed', { check: 'mtu' })).toBe(
      'verdict.someFailed {"check":"check.mtu"}'
    )
  })
})

describe('networkSummary', () => {
  it('summarizes the finished run', () => {
    expect(networkSummary({ run: run(), history: [entry()], t })).toEqual({
      toolId: EXT_ID,
      title: 'hub.title',
      headline: 'verdict.healthy',
      score: 91,
      grade: 'great',
      running: false,
      finishedAt: 200,
    })
  })

  it('takes the DNS server from the run results', () => {
    const results = patch(healthyResults(), 'dnsPublic', { details: { server: '9.9.9.9' } })
    const s = networkSummary({
      run: run({ results, verdict: { rule: 'dnsSlow', params: { system: 400, public: 20 } } }),
      history: [],
      t,
    })
    expect(s.headline).toContain('"server":"9.9.9.9"')
  })

  it('falls back to the latest history entry, and says when a run is in progress', () => {
    const running = run({ status: 'running', verdict: null, score: null, finishedAt: null })
    expect(networkSummary({ run: running, history: [entry()], t })).toMatchObject({
      headline: 'verdict.gatewayLoss {"loss":30}',
      score: 40,
      grade: 'poor',
      running: true,
      finishedAt: 50,
    })
  })

  it('has no headline before the first run', () => {
    expect(networkSummary({ run: null, history: [], t })).toMatchObject({
      headline: null,
      score: null,
      grade: null,
      running: false,
      finishedAt: null,
    })
  })
})
