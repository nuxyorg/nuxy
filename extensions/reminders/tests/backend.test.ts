/* cspell:disable */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createMockCore } from '@nuxyorg/extension-sdk/testing'
import type { NotificationEvent } from '@nuxyorg/core'
import { MAX_TIMEOUT_MS, register } from '../backend.ts'
import { existsSync } from 'fs'
import { join } from 'path'
import manifest from '../manifest.json'
import settingsSchema from '../settings.json'
import type { Reminder } from '../types.ts'

// Tuesday 2026-11-10 14:42 local time.
const NOW = new Date(2026, 10, 10, 14, 42).getTime()
const MIN = 60_000
const at = (d: number, h: number, m = 0) => new Date(2026, 10, d, h, m).getTime()

let core: any
let handlers: Record<string, (payload?: any) => Promise<any>>
let publicChannels: Set<string>
let listeners: Array<(e: NotificationEvent) => void>
let stored: Reminder[] | null

function setup(initial: Reminder[] | null = null, island?: Record<string, unknown>): void {
  stored = initial
  listeners = []
  let n = 0
  ;({ core, handlers, publicChannels } = createMockCore({
    storage: {
      read: vi.fn(async () => stored),
      write: vi.fn(async (_f: string, data: Reminder[]) => {
        stored = JSON.parse(JSON.stringify(data))
      }),
    },
    notifications: {
      show: vi.fn(async () => ({ id: `n${++n}` })),
      close: vi.fn(async () => {}),
      onAction: vi.fn((cb: (e: NotificationEvent) => void) => {
        listeners.push(cb)
        return () => {}
      }),
    },
    ...(island ? { island } : {}),
  }))
  core.i18n.t = (key: string, vars?: Record<string, unknown>) =>
    vars ? `${key}${JSON.stringify(vars)}` : key
  register(core)
}

const list = async (): Promise<Reminder[]> => (await handlers.list()).reminders
const flush = () => vi.advanceTimersByTimeAsync(0)

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('reminders backend: registration & provider', () => {
  beforeEach(() => setup())

  it('registers as tool and provider and exposes the manifest public channels', () => {
    expect(core.registry.registerTool).toHaveBeenCalledWith({ name: 'reminders' })
    expect(core.registry.registerProvider).toHaveBeenCalledWith({ name: 'reminders' })
    expect(publicChannels).toEqual(new Set(manifest.ipc.public))
    expect(core.notifications.onAction).toHaveBeenCalledTimes(1)
  })

  it('eval returns a create item for reminder text', async () => {
    const res = await handlers.eval({ text: '10dk çay' })
    expect(res.items).toHaveLength(1)
    expect(res.items[0]).toMatchObject({
      id: 'com.nuxy.reminders',
      icon: 'alarm',
      execute: { channel: 'create', payload: { text: '10dk çay' } },
    })
    expect(res.items[0].title).toContain('"text":"çay"')
    expect(res.items[0].title).toContain('"remaining":"10m"')
  })

  it('eval ignores bare numbers and plain words', async () => {
    expect(await handlers.eval({ text: '10' })).toEqual({ items: [] })
    expect(await handlers.eval({ text: 'firefox' })).toEqual({ items: [] })
    expect(await handlers.eval({ text: '' })).toEqual({ items: [] })
  })

  it('eval ranks keyword input highest', async () => {
    const kw = await handlers.eval({ text: 'hatırlat 15:30 toplantı' })
    const plain = await handlers.eval({ text: '15:30' })
    expect(kw.items[0].confidence).toBeGreaterThan(plain.items[0].confidence)
  })

  it('glance summarizes active reminders', async () => {
    expect(await handlers.eval({ text: '', glance: true })).toEqual({ items: [] })
    await handlers.create({ text: '10dk çay' })
    await handlers.create({ text: 'yarın 9:00 fatura' })
    const res = await handlers.eval({ text: '', glance: true })
    expect(res.items).toHaveLength(1)
    expect(res.items[0].title).toMatch(/^glance\.title.*"count":2/)
    expect(res.items[0].subtitle).toBe('çay')
    expect(res.items[0].glanceShort).toBeTruthy()
    expect(res.items[0].title).toContain(JSON.stringify(res.items[0].glanceShort).slice(1, -1))
  })
})

describe('reminders backend: IPC', () => {
  beforeEach(() => setup())

  it('create stores a reminder and asks the shell to hide', async () => {
    const res = await handlers.create({ text: 'hatırlat 15:30 toplantı' })
    expect(res.hide).toBe(true)
    expect(res.reminder).toMatchObject({ text: 'toplantı', dueAt: at(10, 15, 30), createdAt: NOW })
    expect(stored).toHaveLength(1)
    expect(await list()).toHaveLength(1)
  })

  it('create rejects unparseable text', async () => {
    await expect(handlers.create({ text: 'firefox' })).rejects.toThrow()
    expect(stored).toBeNull()
  })

  it('update changes text and time and re-arms', async () => {
    const { reminder } = await handlers.create({ text: '10dk çay' })
    const updated = await handlers.update({ id: reminder.id, text: 'yeşil çay', when: '30dk' })
    expect(updated).toMatchObject({ text: 'yeşil çay', dueAt: NOW + 30 * MIN })
    await vi.advanceTimersByTimeAsync(10 * MIN)
    expect(core.notifications.show).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(20 * MIN)
    expect(core.notifications.show).toHaveBeenCalledTimes(1)
  })

  it('update can set a repeat rule and reactivates a done reminder', async () => {
    const { reminder } = await handlers.create({ text: '1dk x' })
    await vi.advanceTimersByTimeAsync(MIN)
    expect((await list())[0].firedAt).toBeDefined()
    const updated = await handlers.update({ id: reminder.id, when: 'her gün 9:00' })
    expect(updated.firedAt).toBeUndefined()
    expect(updated.repeat).toEqual({ every: 'day', at: '09:00' })
    expect(updated.dueAt).toBe(at(11, 9))
  })

  it('update rejects an unparseable time', async () => {
    const { reminder } = await handlers.create({ text: '10dk çay' })
    await expect(handlers.update({ id: reminder.id, when: 'never' })).rejects.toThrow()
    await expect(handlers.update({ id: 'nope', text: 'x' })).rejects.toThrow()
  })

  it('delete removes reminders, cancels timers and closes notifications', async () => {
    const a = (await handlers.create({ text: '1dk a' })).reminder
    const b = (await handlers.create({ text: '10dk b' })).reminder
    await vi.advanceTimersByTimeAsync(MIN)
    expect(core.notifications.show).toHaveBeenCalledTimes(1)
    await handlers.delete({ ids: [a.id, b.id] })
    expect(core.notifications.close).toHaveBeenCalledWith('n1')
    expect(await list()).toEqual([])
    await vi.advanceTimersByTimeAsync(20 * MIN)
    expect(core.notifications.show).toHaveBeenCalledTimes(1)
  })

  it('snooze postpones active reminders and revives done ones', async () => {
    const a = (await handlers.create({ text: '1dk a' })).reminder
    const b = (await handlers.create({ text: '20dk b' })).reminder
    await vi.advanceTimersByTimeAsync(MIN)
    await handlers.snooze({ ids: [a.id, b.id], minutes: 5 })
    const [ra, rb] = [...(await list())].sort((x, y) => x.dueAt - y.dueAt)
    expect(ra).toMatchObject({ id: a.id, dueAt: NOW + 6 * MIN, snoozedFrom: NOW + MIN })
    expect(ra.firedAt).toBeUndefined()
    expect(rb).toMatchObject({ id: b.id, dueAt: NOW + 25 * MIN, snoozedFrom: NOW + 20 * MIN })
  })

  it('clearDone removes only done reminders', async () => {
    await handlers.create({ text: '1dk a' })
    await handlers.create({ text: '10dk b' })
    await vi.advanceTimersByTimeAsync(MIN)
    expect(await handlers.clearDone()).toEqual({ removed: 1 })
    expect((await list()).map((r) => r.text)).toEqual(['b'])
  })
})

describe('reminders backend: scheduling', () => {
  it('fires a notification with a snooze action and a deeplink', async () => {
    setup()
    const { reminder } = await handlers.create({ text: '10dk çay' })
    await vi.advanceTimersByTimeAsync(10 * MIN - 1)
    expect(core.notifications.show).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(core.notifications.show).toHaveBeenCalledWith({
      title: 'notification.title',
      body: 'çay',
      urgency: 'normal',
      sound: 'kalimba',
      actions: [{ id: 'snooze', label: expect.stringContaining('notification.snooze') }],
      tag: `reminder:${reminder.id}`,
      openTool: `reminder/${reminder.id}`,
    })
    expect((await list())[0]).toMatchObject({ firedAt: NOW + 10 * MIN })
    expect((await list())[0].missed).toBeUndefined()
  })

  it('the notification snooze action re-fires 10 minutes later', async () => {
    setup()
    const { reminder } = await handlers.create({ text: '1dk çay' })
    await vi.advanceTimersByTimeAsync(MIN)
    listeners.forEach((l) => l({ id: 'n1', tag: `reminder:${reminder.id}`, action: 'snooze' }))
    await flush()
    expect((await list())[0]).toMatchObject({ dueAt: NOW + 11 * MIN })
    await vi.advanceTimersByTimeAsync(10 * MIN)
    expect(core.notifications.show).toHaveBeenCalledTimes(2)
  })

  it('arms reminders beyond the 2^31 ms setTimeout limit in chunks', async () => {
    setup()
    const { reminder } = await handlers.create({ text: '30g yıllık izin' })
    const due = reminder.dueAt
    expect(due - NOW).toBeGreaterThan(MAX_TIMEOUT_MS)
    await vi.advanceTimersByTimeAsync(MAX_TIMEOUT_MS)
    expect(core.notifications.show).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(due - NOW - MAX_TIMEOUT_MS - 1)
    expect(core.notifications.show).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(core.notifications.show).toHaveBeenCalledTimes(1)
  })

  it('schedules the next occurrence of a repeating reminder', async () => {
    setup()
    await handlers.create({ text: 'her gün 15:00 su iç' })
    await vi.advanceTimersByTimeAsync(18 * MIN)
    expect(core.notifications.show).toHaveBeenCalledTimes(1)
    const r = (await list())[0]
    expect(r.firedAt).toBeUndefined()
    expect(r.lastFiredAt).toBe(at(10, 15))
    expect(r.dueAt).toBe(at(11, 15))
    await vi.advanceTimersByTimeAsync(24 * 60 * MIN)
    expect(core.notifications.show).toHaveBeenCalledTimes(2)
  })

  it('re-arms stored reminders at startup and fires missed ones with a note', async () => {
    setup([
      { id: 'future', text: 'future', dueAt: NOW + 5 * MIN, createdAt: NOW - MIN },
      { id: 'past', text: 'past', dueAt: NOW - 60 * MIN, createdAt: NOW - 120 * MIN },
      { id: 'done', text: 'done', dueAt: NOW - 90 * MIN, createdAt: 0, firedAt: NOW - 90 * MIN },
    ])
    await flush()
    expect(core.notifications.show).toHaveBeenCalledTimes(1)
    expect(core.notifications.show.mock.calls[0][0].body).toMatch(/^notification\.missedBody/)
    const past = (await list()).find((r) => r.id === 'past')!
    expect(past).toMatchObject({ missed: true, firedAt: NOW })
    await vi.advanceTimersByTimeAsync(5 * MIN)
    expect(core.notifications.show).toHaveBeenCalledTimes(2)
    expect(core.notifications.show.mock.calls[1][0].body).toBe('future')
  })

  it('survives a storage read failure', async () => {
    setup()
    core.storage.read.mockRejectedValueOnce(new Error('boom'))
    register(core)
    await flush()
    expect(core.logger.error).toHaveBeenCalled()
  })

  it('logs instead of throwing when the notification fails', async () => {
    setup()
    core.notifications.show.mockRejectedValueOnce(new Error('no daemon'))
    await handlers.create({ text: '1dk a' })
    await vi.advanceTimersByTimeAsync(MIN)
    expect(core.logger.error).toHaveBeenCalled()
    expect((await list())[0].firedAt).toBe(NOW + MIN)
  })
})

describe('reminders backend: island', () => {
  let islandListeners: Array<(e: any) => void>

  function setupIsland(initial: Reminder[] | null = null, available = true): void {
    islandListeners = []
    let n = 0
    setup(initial, {
      show: vi.fn(async () => ({ id: `i${++n}`, available })),
      dismiss: vi.fn(async () => {}),
      setStatus: vi.fn(async () => {}),
      onAction: vi.fn((cb: (e: any) => void) => {
        islandListeners.push(cb)
        return () => {}
      }),
    })
  }

  it('declares the island permission', () => {
    expect(manifest.permissions).toContain('island')
  })

  it('shows a due reminder on the island instead of a notification', async () => {
    setupIsland()
    const { reminder } = await handlers.create({ text: '10dk çay' })
    await vi.advanceTimersByTimeAsync(10 * MIN)
    expect(core.island.show).toHaveBeenCalledWith({
      title: 'çay',
      body: 'island.caption',
      icon: 'alarm',
      priority: 'high',
      duration: 12_000,
      sound: 'kalimba',
      actions: [{ id: 'snooze', label: expect.stringContaining('notification.snooze') }],
      tag: `reminder:${reminder.id}`,
      openTool: `reminder/${reminder.id}`,
    })
    expect(core.notifications.show).not.toHaveBeenCalled()
  })

  it('plays the sound chosen in settings, or none when set to silent', async () => {
    setupIsland()
    core.settings.read.mockImplementation(async (k: string) => (k === 'sound' ? 'sparkling' : null))
    await handlers.create({ text: '1dk çay' })
    await vi.advanceTimersByTimeAsync(MIN)
    expect(core.island.show.mock.calls[0][0].sound).toBe('sparkling')

    core.settings.read.mockImplementation(async (k: string) => (k === 'sound' ? 'none' : null))
    await handlers.create({ text: '1dk su' })
    await vi.advanceTimersByTimeAsync(MIN)
    expect(core.island.show.mock.calls[1][0]).not.toHaveProperty('sound')
  })

  it('declares a sound setting whose default matches the backend', () => {
    const field = settingsSchema.fields.find((f: { key: string }) => f.key === 'sound')
    expect(field).toMatchObject({ type: 'select', default: 'kalimba' })
    const values = field!.options.map((o: { value: string }) => o.value)
    expect(values).toContain('none')
    expect(manifest.entry).toMatchObject({ settings: 'settings.json' })
    expect(existsSync(join(__dirname, '..', 'sounds', 'kalimba.oga'))).toBe(true)
  })

  it('falls back to a notification when no island anchor is connected', async () => {
    setupIsland(null, false)
    await handlers.create({ text: '1dk çay' })
    await vi.advanceTimersByTimeAsync(MIN)
    expect(core.island.show).toHaveBeenCalledTimes(1)
    expect(core.notifications.show).toHaveBeenCalledTimes(1)
  })

  it('a missed reminder says when it was due', async () => {
    setupIsland([{ id: 'r1', text: 'old', dueAt: NOW - 30 * MIN, createdAt: NOW - 60 * MIN }])
    await flush()
    expect(core.island.show.mock.calls[0][0].body).toMatch(/^island\.missed/)
  })

  it('the island snooze action re-fires 10 minutes later', async () => {
    setupIsland()
    const { reminder } = await handlers.create({ text: '1dk çay' })
    await vi.advanceTimersByTimeAsync(MIN)
    islandListeners.forEach((l) =>
      l({ id: 'i1', tag: `reminder:${reminder.id}`, action: 'snooze' })
    )
    await flush()
    expect((await list())[0]).toMatchObject({ dueAt: NOW + 11 * MIN })
    await vi.advanceTimersByTimeAsync(10 * MIN)
    expect(core.island.show).toHaveBeenCalledTimes(2)
  })

  it('deleting a reminder dismisses its island activity', async () => {
    setupIsland()
    const { reminder } = await handlers.create({ text: '1dk çay' })
    await vi.advanceTimersByTimeAsync(MIN)
    await handlers.delete({ ids: [reminder.id] })
    expect(core.island.dismiss).toHaveBeenCalledWith('i1')
  })

  it('keeps the next upcoming reminder as the island status', async () => {
    setupIsland()
    await flush()
    expect(core.island.setStatus).toHaveBeenLastCalledWith(null)
    const a = (await handlers.create({ text: '10dk çay' })).reminder
    await handlers.create({ text: '30dk toplantı' })
    expect(core.island.setStatus).toHaveBeenLastCalledWith({
      title: 'çay',
      body: expect.stringContaining('island.more'),
      icon: 'alarm',
      endsAt: a.dueAt,
      openTool: `reminder/${a.id}`,
    })
    await vi.advanceTimersByTimeAsync(10 * MIN)
    expect(core.island.setStatus).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: 'toplantı', body: undefined })
    )
    await handlers.clearDone()
    await handlers.delete({ ids: (await list()).map((r) => r.id) })
    expect(core.island.setStatus).toHaveBeenLastCalledWith(null)
  })
})
