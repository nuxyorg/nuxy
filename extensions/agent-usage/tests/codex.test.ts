import { describe, it, expect } from 'vitest'
import { parseCodexSession, codexWindows } from '../utils/codex.ts'

function tokenCount(timestamp: string, total: Record<string, number> | null, rateLimits: unknown) {
  return JSON.stringify({
    timestamp,
    type: 'event_msg',
    payload: {
      type: 'token_count',
      info: total ? { total_token_usage: total } : null,
      rate_limits: rateLimits,
    },
  })
}

const LIMITS = {
  primary: { used_percent: 10, window_minutes: 300, resets_at: 1_800_000_000 },
  secondary: { used_percent: 55.5, window_minutes: 10080, resets_at: 1_800_500_000 },
  plan_type: 'plus',
}

describe('parseCodexSession', () => {
  it('takes the last token count and the last rate limits', () => {
    const text = [
      JSON.stringify({ type: 'session_meta', payload: {} }),
      tokenCount(
        '2026-11-18T10:00:00Z',
        { input_tokens: 100, cached_input_tokens: 40, output_tokens: 5 },
        LIMITS
      ),
      tokenCount(
        '2026-11-18T10:05:00Z',
        { input_tokens: 300, cached_input_tokens: 200, output_tokens: 20 },
        null
      ),
      'broken {',
    ].join('\n')

    expect(parseCodexSession(text)).toEqual({
      totals: { input: 100, output: 20, cacheRead: 200, cacheWrite: 0, costUsd: null },
      rateLimits: LIMITS,
      limitsAt: Date.parse('2026-11-18T10:00:00Z'),
    })
  })

  it('returns nulls for a session without token counts', () => {
    expect(parseCodexSession('{"type":"session_meta"}\n')).toEqual({
      totals: null,
      rateLimits: null,
      limitsAt: null,
    })
  })
})

describe('codexWindows', () => {
  const now = 1_799_000_000_000

  it('maps primary and secondary windows by length', () => {
    expect(codexWindows(LIMITS, now)).toEqual([
      {
        id: 'primary',
        kind: 'session',
        label: null,
        windowMinutes: 300,
        usedPercent: 10,
        resetsAt: 1_800_000_000_000,
      },
      {
        id: 'secondary',
        kind: 'weekly',
        label: null,
        windowMinutes: 10080,
        usedPercent: 55.5,
        resetsAt: 1_800_500_000_000,
      },
    ])
  })

  it('treats a window whose reset has passed as empty', () => {
    const [w] = codexWindows(LIMITS, 1_800_000_000_001)
    expect(w.usedPercent).toBe(0)
    expect(w.resetsAt).toBeNull()
  })

  it('knows the 30-day window of the free plan', () => {
    const [w] = codexWindows(
      { primary: { used_percent: 10, window_minutes: 43200, resets_at: 1_800_000_000 } },
      now
    )
    expect(w.kind).toBe('monthly')
  })

  it('skips missing windows and garbage', () => {
    expect(codexWindows({ primary: null, secondary: { used_percent: 'x' } }, now)).toEqual([])
    expect(codexWindows(null, now)).toEqual([])
  })
})
