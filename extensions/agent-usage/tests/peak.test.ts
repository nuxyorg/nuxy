import { describe, it, expect } from 'vitest'
import { claudePeak, nowAdvice, adviceText } from '../utils/peak.ts'
import type { AgentUsage, UsageWindow } from '../types.ts'

const HOUR = 3_600_000
/** Wall-clock time in America/Los_Angeles (PST = UTC-8 in late November). */
const pst = (y: number, mo: number, d: number, h: number, mi = 0) =>
  Date.UTC(y, mo - 1, d, h + 8, mi)

const win = (over: Partial<UsageWindow> = {}): UsageWindow => ({
  id: 'w',
  kind: 'session',
  label: null,
  windowMinutes: 300,
  usedPercent: 10,
  resetsAt: null,
  ...over,
})

const agent = (over: Partial<AgentUsage> = {}): AgentUsage => ({
  id: 'claude',
  plan: 'pro',
  windows: [],
  today: null,
  history: [],
  models: null,
  limitsAt: null,
  error: null,
  ...over,
})

const t = (key: string, vars?: Record<string, unknown>) =>
  vars
    ? `${key}(${Object.entries(vars)
        .map(([k, v]) => `${k}=${v}`)
        .join(',')})`
    : key

describe('claudePeak', () => {
  it('is peak on a weekday between 05:00 and 11:00 PT and says when it ends', () => {
    // Friday 2026-11-27 09:30 PST
    const p = claudePeak(pst(2026, 11, 27, 9, 30))
    expect(p.peak).toBe(true)
    expect(p.changesAt).toBe(pst(2026, 11, 27, 11))
  })

  it('is off-peak before 05:00 PT and says when peak starts', () => {
    const p = claudePeak(pst(2026, 11, 27, 4, 0))
    expect(p.peak).toBe(false)
    expect(p.changesAt).toBe(pst(2026, 11, 27, 5))
  })

  it('treats 11:00 PT as off-peak', () => {
    expect(claudePeak(pst(2026, 11, 27, 11, 0)).peak).toBe(false)
  })

  it('after Friday peak, next peak is Monday 05:00 PT', () => {
    const p = claudePeak(pst(2026, 11, 27, 12))
    expect(p.peak).toBe(false)
    expect(p.changesAt).toBe(pst(2026, 11, 30, 5))
  })

  it('weekends are off-peak all day', () => {
    // Saturday 2026-11-28 08:00 PST
    const p = claudePeak(pst(2026, 11, 28, 8))
    expect(p.peak).toBe(false)
    expect(p.changesAt).toBe(pst(2026, 11, 30, 5))
  })

  it('handles daylight saving time (PDT = UTC-7)', () => {
    // Wednesday 2026-07-15 05:30 PDT = 12:30 UTC
    const now = Date.UTC(2026, 6, 15, 12, 30)
    const p = claudePeak(now)
    expect(p.peak).toBe(true)
    expect(p.changesAt).toBe(Date.UTC(2026, 6, 15, 18))
  })

  it('stays exact across the November DST change', () => {
    // Saturday 2026-10-31 10:00 PDT; DST ends Sunday 2026-11-01 → Monday is PST.
    const p = claudePeak(Date.UTC(2026, 9, 31, 17))
    expect(p.changesAt).toBe(pst(2026, 11, 2, 5))
  })
})

describe('nowAdvice', () => {
  const offPeak = pst(2026, 11, 27, 14)
  const peak = pst(2026, 11, 27, 8)

  it('returns null for agents other than Claude', () => {
    expect(nowAdvice(agent({ id: 'codex' }), offPeak)).toBeNull()
  })

  it('go when off-peak and plenty of session left', () => {
    const a = nowAdvice(agent({ windows: [win({ usedPercent: 20 })] }), offPeak)
    expect(a?.verdict).toBe('go')
    expect(a?.reason).toBe('offPeak')
    expect(a?.changesAt).toBe(pst(2026, 11, 30, 5))
  })

  it('caution during peak hours', () => {
    const a = nowAdvice(agent({ windows: [win({ usedPercent: 20 })] }), peak)
    expect(a?.verdict).toBe('caution')
    expect(a?.reason).toBe('peak')
    expect(a?.changesAt).toBe(pst(2026, 11, 27, 11))
  })

  it('wait during peak when the session is already well used', () => {
    const a = nowAdvice(agent({ windows: [win({ usedPercent: 65 })] }), peak)
    expect(a?.verdict).toBe('wait')
    expect(a?.reason).toBe('peakSessionHigh')
  })

  it('wait when the 5-hour session is nearly full, with its reset time', () => {
    const resetsAt = offPeak + 2 * HOUR
    const a = nowAdvice(agent({ windows: [win({ usedPercent: 92, resetsAt })] }), offPeak)
    expect(a?.verdict).toBe('wait')
    expect(a?.reason).toBe('sessionFull')
    expect(a?.changesAt).toBe(resetsAt)
  })

  it('wait when a weekly limit is nearly full', () => {
    const resetsAt = offPeak + 30 * HOUR
    const a = nowAdvice(
      agent({
        windows: [win({ usedPercent: 5 }), win({ kind: 'weekly', usedPercent: 95, resetsAt })],
      }),
      offPeak
    )
    expect(a?.verdict).toBe('wait')
    expect(a?.reason).toBe('weeklyFull')
    expect(a?.changesAt).toBe(resetsAt)
  })

  it('ignores a session window whose reset time already passed', () => {
    const a = nowAdvice(
      agent({ windows: [win({ usedPercent: 99, resetsAt: offPeak - HOUR })] }),
      offPeak
    )
    expect(a?.verdict).toBe('go')
  })
})

describe('adviceText', () => {
  it('adds the countdown to the reason', () => {
    const now = pst(2026, 11, 27, 8)
    const a = nowAdvice(agent(), now)!
    expect(adviceText(a, now, t)).toBe('advice.peak(time=3h 0m)')
  })
})
