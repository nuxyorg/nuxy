/* cspell:ignore rapor */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createMockCore } from '@nuxyorg/extension-sdk/testing'
import type { IslandEvent } from '@nuxyorg/core'
import { register } from '../backend.ts'
import manifest from '../manifest.json'
import type { PomodoroState } from '../types.ts'
import { DEFAULT_DURATIONS, initialState, start } from '../utils/timer.ts'

const NOW = new Date(2026, 10, 15, 10, 0).getTime()
const MIN = 60_000

let core: any
let handlers: Record<string, (payload?: any) => Promise<any>>
let publicChannels: Set<string>
let islandListeners: Array<(e: IslandEvent) => void>
let stored: PomodoroState | null
let settings: Record<string, unknown>

function setup(
  initial: PomodoroState | null = null,
  opts: { island?: boolean; settings?: Record<string, unknown> } = {}
): void {
  stored = initial
  settings = opts.settings ?? {}
  islandListeners = []
  ;({ core, handlers, publicChannels } = createMockCore({
    storage: {
      read: vi.fn(async () => stored),
      write: vi.fn(async (_f: string, data: PomodoroState) => {
        stored = JSON.parse(JSON.stringify(data))
      }),
    },
    settings: {
      read: vi.fn(async (key: string) => settings[key] ?? null),
      write: vi.fn(),
    },
    notifications: {
      show: vi.fn(async () => ({ id: 'n1' })),
      close: vi.fn(async () => {}),
      onAction: vi.fn(() => () => {}),
    },
    island: {
      show: vi.fn(async () => ({ id: 'i1', available: opts.island ?? false })),
      dismiss: vi.fn(async () => {}),
      setStatus: vi.fn(async () => {}),
      onAction: vi.fn((cb: (e: IslandEvent) => void) => {
        islandListeners.push(cb)
        return () => {}
      }),
    },
  }))
  core.i18n.t = (key: string, vars?: Record<string, unknown>) =>
    vars ? `${key}${JSON.stringify(vars)}` : key
  register(core)
}

const flush = () => vi.advanceTimersByTimeAsync(0)
const state = async (): Promise<PomodoroState> => (await handlers.state()).state

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('pomodoro backend: registration & provider', () => {
  beforeEach(() => setup())

  it('registers as tool and provider and exposes the manifest public channels', () => {
    expect(core.registry.registerTool).toHaveBeenCalledWith({ name: 'pomodoro' })
    expect(core.registry.registerProvider).toHaveBeenCalledWith({ name: 'pomodoro' })
    expect(publicChannels).toEqual(new Set(manifest.ipc.public))
    expect(core.island.onAction).toHaveBeenCalledTimes(1)
    expect(core.notifications.onAction).toHaveBeenCalledTimes(1)
  })

  it('eval offers to start a session for pomodoro text', async () => {
    const res = await handlers.eval({ text: 'pomodoro 50 rapor' })
    expect(res.items).toHaveLength(1)
    expect(res.items[0]).toMatchObject({
      id: 'com.nuxy.pomodoro',
      icon: 'clock',
      execute: { channel: 'start', payload: { minutes: 50, task: 'rapor' } },
    })
    expect(await handlers.eval({ text: 'firefox' })).toEqual({ items: [] })
  })

  it('eval offers pause while a session runs', async () => {
    await handlers.start({})
    const res = await handlers.eval({ text: 'pomodoro' })
    expect(res.items[0].execute).toEqual({ channel: 'toggle' })
    expect(res.items[0].title).toMatch(/^provider\.pause/)
  })

  it('glance shows the running session only', async () => {
    expect(await handlers.eval({ glance: true })).toEqual({ items: [] })
    await handlers.start({ task: 'tez' })
    const res = await handlers.eval({ glance: true })
    expect(res.items).toHaveLength(1)
    expect(res.items[0].title).toMatch(/^glance\.running.*"phase":"phase\.work"/)
    expect(res.items[0].subtitle).toBe('tez')
    expect(res.items[0].glanceShort).toBe('25m')
  })
})

describe('pomodoro backend: IPC', () => {
  beforeEach(() => setup())

  it('state returns an idle focus session with default durations', async () => {
    const res = await handlers.state()
    expect(res.durations).toEqual(DEFAULT_DURATIONS)
    expect(res.state).toMatchObject({ phase: 'work', status: 'idle' })
  })

  it('start runs, persists, shows the island status and asks the shell to hide', async () => {
    const res = await handlers.start({ task: 'tez' })
    expect(res.hide).toBe(true)
    expect(res.state).toMatchObject({ status: 'running', endsAt: NOW + 25 * MIN, task: 'tez' })
    expect(stored?.status).toBe('running')
    expect(core.island.setStatus).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: 'tez', endsAt: NOW + 25 * MIN, icon: 'clock' })
    )
  })

  it('start rejects an invalid length', async () => {
    await expect(handlers.start({ minutes: -3 })).rejects.toThrow('error.invalidMinutes')
  })

  it('toggle pauses and resumes', async () => {
    await handlers.start({})
    await vi.advanceTimersByTimeAsync(5 * MIN)
    expect((await handlers.toggle()).state).toMatchObject({
      status: 'paused',
      remainingMs: 20 * MIN,
    })
    expect(core.island.setStatus).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ endsAt: expect.anything() })
    )
    // A paused timer never fires.
    await vi.advanceTimersByTimeAsync(60 * MIN)
    expect(core.island.show).not.toHaveBeenCalled()
    expect((await handlers.toggle()).state).toMatchObject({ status: 'running' })
  })

  it('toggle starts an idle session', async () => {
    expect((await handlers.toggle()).state.status).toBe('running')
  })

  it('skip and reset move the timer', async () => {
    await handlers.start({})
    expect((await handlers.skip()).state).toMatchObject({ phase: 'shortBreak', status: 'idle' })
    await handlers.start({})
    expect((await handlers.reset()).state).toMatchObject({ phase: 'work', status: 'idle' })
    expect(core.island.setStatus).toHaveBeenLastCalledWith(null)
  })

  it('reads durations from settings', async () => {
    setup(null, { settings: { workMinutes: '50', shortBreakMinutes: '10' } })
    const res = await handlers.state()
    expect(res.durations).toMatchObject({ work: 50, shortBreak: 10, longBreak: 15 })
    expect(res.state.remainingMs).toBe(50 * MIN)
  })
})

describe('pomodoro backend: session end', () => {
  it('notifies when focus ends and auto-starts the break by default', async () => {
    setup()
    await handlers.start({ task: 'tez' })
    await vi.advanceTimersByTimeAsync(25 * MIN)
    const s = await state()
    expect(s).toMatchObject({ phase: 'shortBreak', status: 'running', completed: 1 })
    expect(core.island.show).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'done.work', tag: 'pomodoro' })
    )
    // No island anchor → falls back to a desktop notification.
    expect(core.notifications.show).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'done.work', sound: 'kalimba' })
    )
  })

  it('waits for the user after a break by default and offers to start focus', async () => {
    setup(null, { island: true })
    await handlers.start({})
    await vi.advanceTimersByTimeAsync(25 * MIN) // focus → break (auto)
    await vi.advanceTimersByTimeAsync(5 * MIN) // break → focus (waits)
    const s = await state()
    expect(s).toMatchObject({ phase: 'work', status: 'idle' })
    const last = core.island.show.mock.calls.at(-1)[0]
    expect(last.title).toBe('done.break')
    expect(last.actions).toEqual([{ id: 'start', label: 'action.startWork' }])
    expect(core.notifications.show).not.toHaveBeenCalled()

    islandListeners[0]({ id: 'i1', tag: 'pomodoro', action: 'start' })
    await flush()
    expect((await state()).status).toBe('running')
  })

  it('respects the sound and auto-start settings', async () => {
    setup(null, { settings: { autoStartBreaks: false, sound: 'none' } })
    await handlers.start({})
    await vi.advanceTimersByTimeAsync(25 * MIN)
    expect((await state()).status).toBe('idle')
    expect(core.notifications.show.mock.calls[0][0]).not.toHaveProperty('sound')
  })

  it('resumes a running session after a restart and finishes one that ended meanwhile', async () => {
    const d = DEFAULT_DURATIONS
    setup(start(initialState(d, NOW), NOW - 10 * MIN))
    expect((await state()).status).toBe('running')
    await vi.advanceTimersByTimeAsync(15 * MIN)
    expect((await state()).phase).toBe('shortBreak')

    setup(start(initialState(d, NOW), NOW - 30 * MIN))
    await flush()
    expect(await state()).toMatchObject({ phase: 'shortBreak', completed: 1 })
  })
})
