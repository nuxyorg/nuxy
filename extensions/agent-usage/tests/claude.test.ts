import { describe, it, expect } from 'vitest'
import { parseClaudeLimits, sumClaudeTokens } from '../utils/claude.ts'

describe('parseClaudeLimits', () => {
  it('maps the 5-hour, weekly and model-scoped weekly limits', () => {
    const windows = parseClaudeLimits({
      five_hour: { utilization: 12.5, resets_at: '2026-11-18T20:00:00+00:00' },
      seven_day: { utilization: 40, resets_at: '2026-11-22T07:00:00+00:00' },
      seven_day_opus: null,
      limits: [
        {
          kind: 'weekly_scoped',
          percent: 3,
          resets_at: '2026-11-22T07:00:00+00:00',
          scope: { model: { display_name: 'Fable' } },
        },
        { kind: 'something_else', percent: 99 },
      ],
    })
    expect(windows).toEqual([
      {
        id: 'five_hour',
        kind: 'session',
        label: null,
        windowMinutes: 300,
        usedPercent: 12.5,
        resetsAt: Date.parse('2026-11-18T20:00:00Z'),
      },
      {
        id: 'seven_day',
        kind: 'weekly',
        label: null,
        windowMinutes: 10080,
        usedPercent: 40,
        resetsAt: Date.parse('2026-11-22T07:00:00Z'),
      },
      {
        id: 'weekly:Fable',
        kind: 'weekly',
        label: 'Fable',
        windowMinutes: 10080,
        usedPercent: 3,
        resetsAt: Date.parse('2026-11-22T07:00:00Z'),
      },
    ])
  })

  it('clamps percentages and tolerates missing fields', () => {
    const windows = parseClaudeLimits({ five_hour: { utilization: 140 }, seven_day: {} })
    expect(windows.map((w) => [w.usedPercent, w.resetsAt])).toEqual([
      [100, null],
      [0, null],
    ])
  })

  it('returns nothing for garbage', () => {
    expect(parseClaudeLimits(null)).toEqual([])
    expect(parseClaudeLimits('x')).toEqual([])
    expect(parseClaudeLimits({ limits: 'no' })).toEqual([])
  })
})

function line(o: unknown): string {
  return JSON.stringify(o)
}

function assistant(id: string, timestamp: string, usage: Record<string, number>): string {
  return line({ type: 'assistant', timestamp, message: { id, usage } })
}

describe('sumClaudeTokens', () => {
  const since = Date.parse('2026-11-18T00:00:00Z')

  it('adds up assistant usage since the given time, once per message id', () => {
    const a = [
      assistant('m1', '2026-11-18T10:00:00Z', {
        input_tokens: 10,
        output_tokens: 5,
        cache_read_input_tokens: 100,
        cache_creation_input_tokens: 20,
      }),
      // Streaming writes the same message more than once.
      assistant('m1', '2026-11-18T10:00:01Z', {
        input_tokens: 10,
        output_tokens: 5,
        cache_read_input_tokens: 100,
        cache_creation_input_tokens: 20,
      }),
      assistant('old', '2026-11-17T23:59:59Z', { input_tokens: 999, output_tokens: 999 }),
      line({ type: 'user', timestamp: '2026-11-18T10:00:00Z', message: { content: 'hi' } }),
      'not json',
      '',
    ].join('\n')
    const b = assistant('m2', '2026-11-18T11:00:00Z', { input_tokens: 1, output_tokens: 2 })

    expect(sumClaudeTokens([a, b], since)).toEqual({
      input: 11,
      output: 7,
      cacheRead: 100,
      cacheWrite: 20,
      costUsd: null,
    })
  })

  it('returns zeros when nothing matches', () => {
    expect(sumClaudeTokens([''], since)).toEqual({
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      costUsd: null,
    })
  })
})
