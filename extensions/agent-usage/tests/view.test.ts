import { describe, it, expect } from 'vitest'
import {
  agentName,
  windowLabel,
  resetText,
  peakWindow,
  agentMeta,
  todayRows,
  statusText,
  windowTitle,
  planName,
  limitBarSlots,
  LIMIT_BAR_SLOTS,
} from '../utils/view.ts'
import type { AgentUsage, UsageWindow } from '../types.ts'

/** Echoes the key and its variables, so tests can check both. */
const t = (key: string, vars?: Record<string, unknown>) =>
  vars
    ? `${key}(${Object.entries(vars)
        .map(([k, v]) => `${k}=${v}`)
        .join(',')})`
    : key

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

describe('agentName', () => {
  it('uses the product names', () => {
    expect(agentName('claude')).toBe('Claude Code')
    expect(agentName('codex')).toBe('Codex')
    expect(agentName('cursor')).toBe('Cursor')
    expect(agentName('opencode')).toBe('OpenCode')
  })
})

describe('limitBarSlots', () => {
  it(`always returns ${LIMIT_BAR_SLOTS} slots, padded with null`, () => {
    expect(limitBarSlots([])).toEqual([null, null, null])
    expect(limitBarSlots([win()]).map((w) => (w ? w.id : null))).toEqual(['w', null, null])
    const three = [win({ id: 'a' }), win({ id: 'b' }), win({ id: 'c' }), win({ id: 'd' })]
    expect(limitBarSlots(three).map((w) => w!.id)).toEqual(['a', 'b', 'c'])
  })
})

describe('windowLabel', () => {
  it('names each kind and the model of a scoped limit', () => {
    expect(windowLabel(win(), t)).toBe('window.session')
    expect(windowLabel(win({ kind: 'weekly' }), t)).toBe('window.weekly')
    expect(windowLabel(win({ kind: 'weekly', label: 'Fable' }), t)).toBe(
      'window.weeklyModel(model=Fable)'
    )
    expect(windowLabel(win({ kind: 'monthly' }), t)).toBe('window.monthly')
    expect(windowLabel(win({ kind: 'monthly', label: 'Auto' }), t)).toBe('Auto')
    expect(windowLabel(win({ kind: 'other', windowMinutes: 90 }), t)).toBe(
      'window.other(hours=1.5)'
    )
  })
})

describe('resetText', () => {
  it('counts down to the reset', () => {
    expect(resetText(win({ resetsAt: 1_000 + 2 * 3_600_000 }), 1_000, t)).toBe(
      'window.resetsIn(time=2h 0m)'
    )
    expect(resetText(win({ resetsAt: null }), 1_000, t)).toBe('')
  })
})

describe('windowTitle', () => {
  it('joins the name, the used share and the countdown', () => {
    expect(windowTitle(win({ usedPercent: 69.6, resetsAt: 61_000 }), 1_000, t)).toBe(
      'window.session · window.used(percent=70) · window.resetsIn(time=1m)'
    )
    expect(windowTitle(win({ usedPercent: 3 }), 1_000, t)).toBe(
      'window.session · window.used(percent=3)'
    )
  })
})

describe('planName', () => {
  it('capitalizes the plan as the agents report it in lower case', () => {
    expect(planName('pro')).toBe('Pro')
    expect(planName(null)).toBe('')
  })
})

describe('peakWindow', () => {
  it('is the fullest window', () => {
    const a = agent({
      windows: [win({ id: 'a', usedPercent: 5 }), win({ id: 'b', usedPercent: 70 })],
    })
    expect(peakWindow(a)?.id).toBe('b')
    expect(peakWindow(agent())).toBeNull()
  })
})

describe('agentMeta', () => {
  it('shows the plan and the fullest window', () => {
    const a = agent({ windows: [win({ usedPercent: 42.4 })] })
    expect(agentMeta(a, t)).toBe('Pro · window.session window.percent(percent=42)')
  })

  it('falls back to today’s tokens, then to the error', () => {
    const today = { input: 1000, output: 500, cacheRead: 0, cacheWrite: 0, costUsd: null }
    expect(agentMeta(agent({ plan: null, today }), t)).toBe('today.tokens(count=1.5K)')
    expect(agentMeta(agent({ plan: null, error: 'tokenExpired' }), t)).toBe('error.tokenExpired')
  })
})

describe('todayRows', () => {
  it('lists the token kinds and the cost when known', () => {
    const today = { input: 1200, output: 30, cacheRead: 5_000_000, cacheWrite: 0, costUsd: 0.4567 }
    expect(todayRows(agent({ today }), t)).toEqual([
      { label: 'today.input', value: '1.2K' },
      { label: 'today.output', value: '30' },
      { label: 'today.cacheRead', value: '5M' },
      { label: 'today.cacheWrite', value: '0' },
      { label: 'today.cost', value: '$0.46' },
    ])
    expect(todayRows(agent({ today: { ...today, costUsd: null } }), t)).toHaveLength(4)
    expect(todayRows(agent(), t)).toEqual([])
  })
})

describe('statusText', () => {
  const now = 10 * 3_600_000

  it('says live for fresh data and the age of a snapshot', () => {
    expect(statusText(agent({ windows: [win()], limitsAt: now }), now, t)).toBe('status.live')
    expect(
      statusText(agent({ id: 'codex', windows: [win()], limitsAt: now - 3_600_000 }), now, t)
    ).toBe('status.snapshot(time=1h 0m)')
  })

  it('explains missing limits', () => {
    expect(statusText(agent({ id: 'opencode' }), now, t)).toBe('status.noLimits')
    expect(statusText(agent({ id: 'codex' }), now, t)).toBe('status.noSnapshot')
    expect(statusText(agent({ error: 'notLoggedIn' }), now, t)).toBe('')
  })
})
