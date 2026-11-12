import { describe, it, expect, beforeEach } from 'vitest'
import { IslandQueue, type IslandEntry } from './queue.js'

const base = (over: Partial<IslandEntry> = {}): Omit<IslandEntry, 'id' | 'seq'> => ({
  extId: 'ext.a',
  title: 'hello',
  priority: 'normal',
  duration: 5000,
  actions: [],
  openTool: true,
  ...over,
})

describe('IslandQueue', () => {
  let q: IslandQueue
  let n: number
  const add = (over: Partial<IslandEntry> = {}, now = 0) => {
    const id = over.id ?? `i${++n}`
    q.add({ ...base(over), id }, now)
    return id
  }

  beforeEach(() => {
    q = new IslandQueue()
    n = 0
  })

  it('is idle when empty', () => {
    expect(q.update(0)).toBeNull()
    expect(q.nextDeadline()).toBeNull()
  })

  it('shows an activity and closes it after its duration', () => {
    const id = add()
    expect(q.update(0)?.id).toBe(id)
    expect(q.nextDeadline()).toBe(5000)
    expect(q.update(4999)?.id).toBe(id)
    expect(q.update(5000)).toBeNull()
    expect(q.size).toBe(0)
  })

  it('a higher priority interrupts; the interrupted one returns later with full time', () => {
    const low = add({ priority: 'normal' }, 0)
    q.update(0)
    const high = add({ priority: 'high' }, 1000)
    expect(q.update(1000)?.id).toBe(high)
    expect(q.update(6000)?.id).toBe(low)
    expect(q.nextDeadline()).toBe(11000)
  })

  it('equal priority: the newest wins', () => {
    add({}, 0)
    q.update(0)
    const newer = add({}, 100)
    expect(q.update(100)?.id).toBe(newer)
  })

  it('a lower priority waits its turn', () => {
    const high = add({ priority: 'urgent' }, 0)
    q.update(0)
    const low = add({ priority: 'low' }, 100)
    expect(q.update(100)?.id).toBe(high)
    expect(q.update(5000)?.id).toBe(low)
  })

  it('same extension + tag replaces the previous activity', () => {
    const a = add({ tag: 't' })
    const b = add({ tag: 't' })
    expect(q.size).toBe(1)
    expect(q.has(a)).toBe(false)
    expect(q.update(0)?.id).toBe(b)
  })

  it('same tag from another extension does not replace', () => {
    add({ tag: 't' })
    add({ tag: 't', extId: 'ext.b' })
    expect(q.size).toBe(2)
  })

  it('remove is scoped to the owning extension', () => {
    const id = add()
    expect(q.remove(id, 'ext.b')).toBe(false)
    expect(q.remove(id, 'ext.a')).toBe(true)
    expect(q.update(0)).toBeNull()
  })

  it('dismissCurrent closes what is on screen and moves to the next', () => {
    const a = add({}, 0)
    const b = add({ priority: 'high' }, 0)
    expect(q.update(0)?.id).toBe(b)
    expect(q.dismissCurrent()?.id).toBe(b)
    expect(q.update(10)?.id).toBe(a)
  })

  it('suppression (fullscreen) hides everything and defers the timer', () => {
    const id = add({}, 0)
    q.update(0)
    q.setSuppressed(true)
    expect(q.update(2000)).toBeNull()
    expect(q.nextDeadline()).toBeNull()
    expect(q.update(60_000)).toBeNull()
    q.setSuppressed(false)
    expect(q.update(70_000)?.id).toBe(id)
    expect(q.nextDeadline()).toBe(75_000)
  })

  it('remembers the last shown activity for replay', () => {
    const id = add({}, 0)
    q.update(0)
    q.update(5000)
    expect(q.lastShown?.id).toBe(id)
    q.forgetLast(id)
    expect(q.lastShown).toBeNull()
  })

  it('caps the queue by dropping the oldest lowest-priority activity', () => {
    const first = add({ priority: 'low' })
    for (let i = 0; i < 25; i++) add({ priority: 'normal' })
    expect(q.size).toBe(20)
    expect(q.has(first)).toBe(false)
  })
})
