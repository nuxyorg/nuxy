import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  DIAG_SUMMARY_CHANNEL,
  SUMMARY_TIMEOUT_MS,
  collectSummaries,
  parseDiagSummary,
  type DiagSummary,
} from '../diag-summary.ts'

const summary = (over: Partial<DiagSummary> = {}): DiagSummary => ({
  toolId: 'com.nuxy.network-doctor',
  title: 'Network Doctor',
  headline: 'Everything works.',
  score: 92,
  grade: 'great',
  running: false,
  finishedAt: 1000,
  ...over,
})

describe('parseDiagSummary', () => {
  it('accepts a valid summary', () => {
    expect(parseDiagSummary(summary())).toEqual(summary())
  })

  it('accepts a never-run summary', () => {
    const never = summary({ headline: null, score: null, grade: null, finishedAt: null })
    expect(parseDiagSummary(never)).toEqual(never)
  })

  it('unwraps a broker { success, data } reply', () => {
    expect(parseDiagSummary({ success: true, data: summary() })).toEqual(summary())
    expect(parseDiagSummary({ success: false, error: 'x' })).toBeNull()
  })

  it('rejects malformed replies', () => {
    expect(parseDiagSummary(null)).toBeNull()
    expect(parseDiagSummary('x')).toBeNull()
    expect(parseDiagSummary({ ...summary(), toolId: 3 })).toBeNull()
    expect(parseDiagSummary({ ...summary(), title: '' })).toBeNull()
    expect(parseDiagSummary({ ...summary(), grade: 'superb' })).toBeNull()
    expect(parseDiagSummary({ ...summary(), score: Number.NaN })).toBeNull()
  })

  it('clamps and rounds the score', () => {
    expect(parseDiagSummary(summary({ score: 140.4 }))?.score).toBe(100)
    expect(parseDiagSummary(summary({ score: 71.6 }))?.score).toBe(72)
  })
})

describe('collectSummaries', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('asks each tool on the summary channel and keeps the order', async () => {
    const invoke = vi.fn(async (id: string) => summary({ toolId: id, title: id }))
    const out = await collectSummaries(invoke, ['a', 'b'])
    expect(invoke).toHaveBeenCalledWith('a', DIAG_SUMMARY_CHANNEL, {})
    expect(out.map((s) => s.toolId)).toEqual(['a', 'b'])
  })

  it('leaves out tools that are missing, fail, answer badly or answer for another id', async () => {
    const invoke = vi.fn(async (id: string) => {
      if (id === 'missing') throw new Error('Target extension not found')
      if (id === 'bad') return { nope: true }
      if (id === 'other') return summary({ toolId: 'someone-else' })
      return summary({ toolId: id })
    })
    const out = await collectSummaries(invoke, ['ok', 'missing', 'bad', 'other'])
    expect(out.map((s) => s.toolId)).toEqual(['ok'])
  })

  it('leaves out a tool that does not answer in time', async () => {
    const invoke = vi.fn((id: string) =>
      id === 'slow' ? new Promise<never>(() => undefined) : Promise.resolve(summary({ toolId: id }))
    )
    const p = collectSummaries(invoke, ['slow', 'fast'])
    await vi.advanceTimersByTimeAsync(SUMMARY_TIMEOUT_MS)
    expect((await p).map((s) => s.toolId)).toEqual(['fast'])
  })
})
