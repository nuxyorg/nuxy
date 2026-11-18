/** Packets whose `ts` is further than this from now are rejected. */
export const REPLAY_WINDOW_MS = 5 * 60_000
/** IVs are remembered this long (twice the window, so a replay inside it is always caught). */
export const REPLAY_TTL_MS = 10 * 60_000
export const REPLAY_CACHE_SIZE = 2_000

/** Rejects stale packets and IVs seen recently. Bounded: oldest IVs are evicted first. */
export class ReplayGuard {
  private readonly seen = new Map<string, number>()

  constructor(private readonly max = REPLAY_CACHE_SIZE) {}

  get size(): number {
    return this.seen.size
  }

  check(iv: string, ts: number, now: number): 'ok' | 'stale' | 'replay' {
    if (!Number.isFinite(ts) || Math.abs(now - ts) > REPLAY_WINDOW_MS) return 'stale'
    for (const [key, at] of this.seen) {
      if (now - at < REPLAY_TTL_MS) break
      this.seen.delete(key)
    }
    if (this.seen.has(iv)) return 'replay'
    this.seen.set(iv, now)
    while (this.seen.size > this.max) {
      const oldest = this.seen.keys().next().value as string
      this.seen.delete(oldest)
    }
    return 'ok'
  }
}
