import { describe, it, expect } from 'vitest'
import { speedSummary } from '../utils/summary.ts'
import { emptyResult } from '../utils/runner.ts'
import { scoreResult } from '../utils/score.ts'
import type { HistoryEntry, RunSnapshot, SpeedResult } from '../types.ts'

const t = (key: string, params?: Record<string, string | number>) =>
  params ? `${key} ${JSON.stringify(params)}` : key

const FULL: SpeedResult = {
  ...emptyResult(),
  pingMs: 12.3,
  jitterMs: 1,
  downloadMbps: 340.4,
  uploadMbps: 41.25,
}

const run = (over: Partial<RunSnapshot> = {}): RunSnapshot => ({
  status: 'done',
  phase: 'upload',
  phaseProgress: 1,
  liveMbps: null,
  result: FULL,
  startedAt: 100,
  finishedAt: 200,
  error: null,
  ...over,
})

describe('speedSummary', () => {
  it('summarizes the finished test: speeds, ping and the quality score', () => {
    const score = scoreResult(FULL)!
    expect(speedSummary({ run: run(), history: [], t, locale: 'en' })).toEqual({
      toolId: 'com.nuxy.speed-test',
      title: 'hub.title',
      headline: 'hub.headline {"down":"340","up":"41.3","ping":"12"}',
      score: score.overall,
      grade: score.grade,
      running: false,
      finishedAt: 200,
    })
  })

  it('falls back to the latest saved test and says when one is running', () => {
    const saved: HistoryEntry = { ...FULL, downloadMbps: 50, at: 70 }
    const s = speedSummary({
      run: run({ status: 'running', result: emptyResult(), finishedAt: null }),
      history: [saved],
      t,
      locale: 'en',
    })
    expect(s).toMatchObject({ running: true, finishedAt: 70 })
    expect(s.headline).toContain('"down":"50.0"')
  })

  it('has no score for an incomplete result, and no headline before the first test', () => {
    const partial = run({ result: { ...FULL, uploadMbps: null } })
    const s = speedSummary({ run: partial, history: [], t, locale: 'en' })
    expect(s).toMatchObject({ score: null, grade: null })
    expect(s.headline).toContain('"up":"—"')
    expect(speedSummary({ run: null, history: [], t, locale: 'en' })).toMatchObject({
      headline: null,
      score: null,
      grade: null,
      finishedAt: null,
    })
  })
})
