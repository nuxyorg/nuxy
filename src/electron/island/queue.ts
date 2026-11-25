import type { IslandAction, IslandPriority } from '@nuxyorg/core'

/** A validated activity owned by one extension. */
export interface IslandEntry {
  id: string
  extId: string
  title: string
  body?: string
  icon?: string
  tag?: string
  priority: IslandPriority
  duration: number
  actions: IslandAction[]
  openTool: boolean | string
  /** freedesktop sound name played when the entry first appears. */
  sound?: string
  /** Insertion order; newer wins among equal priorities. */
  seq: number
}

const RANK: Record<IslandPriority, number> = { low: 0, normal: 1, high: 2, urgent: 3 }
export const MAX_QUEUED = 20

/** `a` should be on screen rather than `b`. */
function outranks(a: IslandEntry, b: IslandEntry): boolean {
  const d = RANK[a.priority] - RANK[b.priority]
  return d !== 0 ? d > 0 : a.seq > b.seq
}

/**
 * Pure priority queue for island activities. One activity is on screen at a
 * time; its timer starts when it is shown and restarts if it is interrupted.
 * While suppressed (fullscreen on the anchor's monitor) nothing is shown and
 * nothing expires.
 */
export class IslandQueue {
  private items = new Map<string, IslandEntry>()
  private seq = 0
  private current: IslandEntry | null = null
  private shownAt: number | null = null
  private suppressed = false
  private last: IslandEntry | null = null

  get size(): number {
    return this.items.size
  }

  get lastShown(): IslandEntry | null {
    return this.last
  }

  /** True while fullscreen on the anchor's monitor hides the island. */
  get isSuppressed(): boolean {
    return this.suppressed
  }

  has(id: string): boolean {
    return this.items.has(id)
  }

  add(entry: Omit<IslandEntry, 'seq'>, _now: number): IslandEntry {
    if (entry.tag !== undefined) {
      for (const other of this.items.values()) {
        if (other.extId === entry.extId && other.tag === entry.tag) this.drop(other.id)
      }
    }
    const full: IslandEntry = { ...entry, seq: ++this.seq }
    this.items.set(full.id, full)
    while (this.items.size > MAX_QUEUED) {
      let victim: IslandEntry | null = null
      for (const e of this.items.values()) {
        if (e === this.current) continue
        if (!victim || outranks(victim, e)) victim = e
      }
      if (!victim) break
      this.drop(victim.id)
    }
    return full
  }

  /** Removes an activity if it belongs to `extId`. */
  remove(id: string, extId: string): boolean {
    const e = this.items.get(id)
    if (!e || e.extId !== extId) return false
    this.drop(id)
    this.forgetLast(id)
    return true
  }

  /** Closes the activity on screen (user dismissed it). */
  dismissCurrent(): IslandEntry | null {
    const cur = this.current
    if (cur) this.drop(cur.id)
    return cur
  }

  forgetLast(id: string): void {
    if (this.last?.id === id) this.last = null
  }

  setSuppressed(suppressed: boolean): void {
    if (this.suppressed === suppressed) return
    this.suppressed = suppressed
    // Whatever was on screen goes back in line and gets its full time later.
    this.current = null
    this.shownAt = null
  }

  /** Expires and (re)selects; returns the activity that should be on screen. */
  update(now: number): IslandEntry | null {
    if (this.suppressed) return null
    if (this.current && this.shownAt !== null && now - this.shownAt >= this.current.duration) {
      this.drop(this.current.id)
    }
    let top: IslandEntry | null = null
    for (const e of this.items.values()) if (!top || outranks(e, top)) top = e
    if (top !== this.current) {
      this.current = top
      this.shownAt = top ? now : null
      if (top) this.last = top
    }
    return this.current
  }

  /** When the on-screen activity expires, or null. */
  nextDeadline(): number | null {
    if (this.suppressed || !this.current || this.shownAt === null) return null
    return this.shownAt + this.current.duration
  }

  private drop(id: string): void {
    this.items.delete(id)
    if (this.current?.id === id) {
      this.current = null
      this.shownAt = null
    }
  }
}
