import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createMockCore } from '@nuxyorg/extension-sdk/testing'
import { register } from '../backend.ts'
import manifest from '../manifest.json'

const NOW = new Date(2026, 10, 28, 10, 0).getTime()
const MIN = 60_000

let core: any
let handlers: Record<string, (payload?: any) => Promise<any>>
let publicChannels: Set<string>
let session: { active: boolean; startedAt: number | null; expiresAt: number | null }
let settings: Record<string, unknown>

const inactive = () => ({ active: false, startedAt: null, expiresAt: null })

function setup(opts: { settings?: Record<string, unknown> } = {}): void {
  session = inactive()
  settings = opts.settings ?? {}
  ;({ core, handlers, publicChannels } = createMockCore({
    settings: {
      read: vi.fn(async (key: string) => settings[key] ?? null),
      write: vi.fn(),
    },
  }))
  core.elevate = {
    run: vi.fn(),
    status: vi.fn(async () => session),
    start: vi.fn(async (m: number) => {
      session = { active: true, startedAt: Date.now(), expiresAt: Date.now() + m * MIN }
      return session
    }),
    stop: vi.fn(async () => {
      session = inactive()
      return session
    }),
  }
  core.i18n.t = (key: string, vars?: Record<string, unknown>) =>
    vars ? `${key}${JSON.stringify(vars)}` : key
  register(core)
}

const flush = () => vi.advanceTimersByTimeAsync(0)

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('admin-session backend', () => {
  beforeEach(() => setup())

  it('registers as tool and provider and exposes the manifest public channels', () => {
    expect(core.registry.registerTool).toHaveBeenCalledWith({ name: 'admin-session' })
    expect(core.registry.registerProvider).toHaveBeenCalledWith({ name: 'admin-session' })
    expect(publicChannels).toEqual(new Set(manifest.ipc.public))
  })

  it('declares only the permissions it uses', () => {
    expect(new Set(manifest.permissions)).toEqual(new Set(['elevate', 'elevate.session', 'island']))
  })

  it('state returns the session and the default length (15 min unless set)', async () => {
    expect(await handlers.state()).toEqual({ session: inactive(), defaultMinutes: 15 })
    setup({ settings: { defaultMinutes: '30' } })
    expect((await handlers.state()).defaultMinutes).toBe(30)
  })

  it('start opens a session and shows a countdown on the island', async () => {
    const res = await handlers.start({ minutes: 10 })
    expect(core.elevate.start).toHaveBeenCalledWith(10)
    expect(res.session).toMatchObject({ active: true, expiresAt: NOW + 10 * MIN })
    expect(core.island.setStatus).toHaveBeenLastCalledWith(
      expect.objectContaining({ endsAt: NOW + 10 * MIN, icon: 'unlock' })
    )
  })

  it('start without minutes uses the default length', async () => {
    await handlers.start({})
    expect(core.elevate.start).toHaveBeenCalledWith(15)
  })

  it('start rejects minutes out of range before asking for a password', async () => {
    await expect(handlers.start({ minutes: 0 })).rejects.toThrow('error.invalidMinutes')
    await expect(handlers.start({ minutes: 999 })).rejects.toThrow('error.invalidMinutes')
    expect(core.elevate.start).not.toHaveBeenCalled()
  })

  it('translates kernel errors (dismissed password dialog)', async () => {
    core.elevate.start.mockRejectedValueOnce(new Error('dismissed: password dialog dismissed'))
    await expect(handlers.start({ minutes: 5 })).rejects.toThrow('error.dismissed')
  })

  it('stop ends the session and clears the island status', async () => {
    await handlers.start({ minutes: 10 })
    const res = await handlers.stop()
    expect(core.elevate.stop).toHaveBeenCalled()
    expect(res.session.active).toBe(false)
    expect(core.island.setStatus).toHaveBeenLastCalledWith(null)
  })

  it('clears the island status when the session runs out', async () => {
    await handlers.start({ minutes: 1 })
    session = inactive()
    await vi.advanceTimersByTimeAsync(MIN + 1000)
    await flush()
    expect(core.island.setStatus).toHaveBeenLastCalledWith(null)
  })

  it('eval offers to open a session for the typed length', async () => {
    const { items } = await handlers.eval({ text: 'sudo 20' })
    expect(items).toHaveLength(1)
    expect(items[0].title).toBe('provider.start{"minutes":20}')
    expect(items[0].execute).toEqual({ channel: 'start', payload: { minutes: 20 } })
    expect((await handlers.eval({ text: 'weather' })).items).toEqual([])
  })

  it('eval offers to end an open session; glance shows the time left', async () => {
    await handlers.start({ minutes: 10 })
    const { items } = await handlers.eval({ text: 'sudo' })
    expect(items[0].execute).toEqual({ channel: 'stop' })
    const glance = await handlers.eval({ glance: true })
    expect(glance.items).toHaveLength(1)
    setup()
    expect((await handlers.eval({ glance: true })).items).toEqual([])
  })
})
