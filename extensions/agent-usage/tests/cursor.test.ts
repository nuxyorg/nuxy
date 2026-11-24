import { describe, it, expect } from 'vitest'
import {
  CURSOR_AGG_URL,
  CURSOR_EVENTS_URL,
  CURSOR_USAGE_URL,
  decryptCursorToken,
  parseCursorAggregates,
  parseCursorEvents,
  parseCursorLimits,
} from '../utils/cursor.ts'
import { buildEmptyHistory, todayFromHistory } from '../utils/history.ts'

describe('decryptCursorToken', () => {
  it('returns a plaintext JWT unchanged', async () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.e30.sig'
    expect(await decryptCursorToken(jwt, new TextEncoder().encode('unused'))).toBe(jwt)
  })

  it('decrypts a cursor-safe-storage:v1 envelope (Electron OSCrypt v10/v11 CBC)', async () => {
    // Sealed offline with password "test-password" and the Chromium OSCrypt recipe.
    const sealed =
      'cursor-safe-storage:v1:djExgxMislcwUCy+LHdJb/OPkulSmBAWYreoFJNxyjoSt8jFjqHXi+4jTeGBvn/EkKMT'
    expect(await decryptCursorToken(sealed, new TextEncoder().encode('test-password'))).toBe(
      'eyJhbGciOiJIUzI1NiJ9.payload.sig'
    )
  })

  it('returns null for garbage ciphertext', async () => {
    expect(
      await decryptCursorToken('cursor-safe-storage:v1:not-valid!!!', new TextEncoder().encode('x'))
    ).toBeNull()
  })
})

describe('parseCursorLimits', () => {
  const START = 1_795_170_687_000
  const END = 1_797_762_687_000

  it('maps total / Auto / API percent used onto monthly windows', () => {
    const windows = parseCursorLimits({
      billingCycleStart: String(START),
      billingCycleEnd: String(END),
      planUsage: {
        totalPercentUsed: 9.48,
        autoPercentUsed: 5.65,
        apiPercentUsed: 86.13,
        limit: 2000,
        totalSpend: 4480,
      },
    })
    expect(windows).toEqual([
      {
        id: 'monthly',
        kind: 'monthly',
        label: null,
        windowMinutes: 43_200,
        usedPercent: 9.48,
        resetsAt: END,
      },
      {
        id: 'auto',
        kind: 'monthly',
        label: 'Auto',
        windowMinutes: 43_200,
        usedPercent: 5.65,
        resetsAt: END,
      },
      {
        id: 'api',
        kind: 'monthly',
        label: 'API',
        windowMinutes: 43_200,
        usedPercent: 86.13,
        resetsAt: END,
      },
    ])
  })

  it('skips missing percent fields and clamps out-of-range values', () => {
    expect(
      parseCursorLimits({
        billingCycleEnd: String(END),
        planUsage: { totalPercentUsed: 150, autoPercentUsed: 'x' },
      })
    ).toEqual([
      {
        id: 'monthly',
        kind: 'monthly',
        label: null,
        windowMinutes: 43_200,
        usedPercent: 100,
        resetsAt: END,
      },
    ])
    expect(parseCursorLimits(null)).toEqual([])
  })
})

describe('parseCursorAggregates', () => {
  it('reads token totals and cost (cents → USD) from GetAggregatedUsageEvents', () => {
    expect(
      parseCursorAggregates({
        totalInputTokens: '1218341',
        totalOutputTokens: '482633',
        totalCacheWriteTokens: '795323',
        totalCacheReadTokens: '51261800',
        totalCostCents: 3070.42794,
      })
    ).toEqual({
      input: 1_218_341,
      output: 482_633,
      cacheRead: 51_261_800,
      cacheWrite: 795_323,
      costUsd: 30.7,
    })
  })

  it('treats missing totals as zero with a null cost', () => {
    expect(parseCursorAggregates({})).toEqual({
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      costUsd: null,
    })
  })
})

describe('parseCursorEvents', () => {
  const NOW = new Date(2026, 10, 24, 12, 0).getTime()

  it('buckets events by local day and rolls up models by spend', () => {
    const history = buildEmptyHistory(NOW)
    const yesterday = NOW - 86_400_000
    const models = parseCursorEvents(
      [
        {
          timestamp: String(NOW),
          model: 'default',
          tokenUsage: {
            inputTokens: 100,
            outputTokens: 20,
            cacheReadTokens: 50,
            totalCents: 10,
          },
        },
        {
          timestamp: String(yesterday),
          model: 'claude-opus-5-5-high',
          tokenUsage: {
            inputTokens: 1,
            outputTokens: 200,
            cacheWriteTokens: 5,
            totalCents: 80,
          },
        },
        {
          timestamp: String(NOW),
          model: 'default',
          tokenUsage: { inputTokens: 3, outputTokens: 1, totalCents: 1 },
        },
      ],
      history
    )
    expect(todayFromHistory(history, NOW)).toMatchObject({
      input: 103,
      output: 21,
      cacheRead: 50,
    })
    expect(history[history.length - 2].totals.output).toBe(200)
    expect(models.map((m) => m.model)).toEqual(['claude-opus-5-5-high', 'default'])
    expect(models[0].totals.costUsd).toBeCloseTo(0.8)
    expect(models[1].requests).toBe(2)
  })
})

describe('Cursor API URLs', () => {
  it('points at the DashboardService Connect endpoints', () => {
    expect(CURSOR_USAGE_URL).toContain('GetCurrentPeriodUsage')
    expect(CURSOR_AGG_URL).toContain('GetAggregatedUsageEvents')
    expect(CURSOR_EVENTS_URL).toContain('GetFilteredUsageEvents')
  })
})
