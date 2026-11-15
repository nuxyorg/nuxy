import { describe, it, expect } from 'vitest'
import { ReplayGuard, REPLAY_WINDOW_MS } from '../utils/replay.ts'

describe('ReplayGuard', () => {
  const now = 1_800_000_000_000

  it('accepts a fresh packet once and rejects the same IV again', () => {
    const g = new ReplayGuard()
    expect(g.check('iv1', now, now)).toBe('ok')
    expect(g.check('iv1', now, now + 1000)).toBe('replay')
    expect(g.check('iv2', now, now + 1000)).toBe('ok')
  })

  it('rejects timestamps outside ±5 minutes', () => {
    const g = new ReplayGuard()
    expect(REPLAY_WINDOW_MS).toBe(5 * 60_000)
    expect(g.check('a', now - REPLAY_WINDOW_MS - 1, now)).toBe('stale')
    expect(g.check('b', now + REPLAY_WINDOW_MS + 1, now)).toBe('stale')
    expect(g.check('c', now - REPLAY_WINDOW_MS, now)).toBe('ok')
  })

  it('forgets IVs after 10 minutes', () => {
    const g = new ReplayGuard()
    g.check('iv', now, now)
    expect(g.check('iv', now + 10 * 60_000, now + 10 * 60_000 + 1)).toBe('ok')
  })

  it('stays bounded (oldest entries evicted)', () => {
    const g = new ReplayGuard(3)
    for (const iv of ['a', 'b', 'c', 'd']) g.check(iv, now, now)
    expect(g.size).toBe(3)
    expect(g.check('a', now, now)).toBe('ok')
  })
})
