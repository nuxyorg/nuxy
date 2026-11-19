/* cspell:disable -- Turkish/English date vocabulary and fixtures. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createMockCore } from '@nuxyorg/extension-sdk/testing'
import { CACHE_TTL_MS, register } from '../backend.ts'
import manifest from '../manifest.json'
import { EDS_SCRIPT } from '../utils/eds-script.ts'
import type { RawEvent } from '../types.ts'

const NOW = new Date(2026, 10, 10, 10, 0) // Tue 10 Nov 2026 10:00 local

const SOURCES = [
  { uid: 'system-calendar', name: 'Personal', color: '#62a0ea', backend: 'local', readonly: false },
  { uid: 'birthdays', name: 'Birthdays', color: '#ffbe6f', backend: 'contacts', readonly: true },
]

function ev(summary: string, start: Date, minutes = 60, extra: Partial<RawEvent> = {}): RawEvent {
  return {
    uid: summary,
    rid: null,
    source: 'system-calendar',
    summary,
    location: '',
    description: '',
    start: start.toISOString(),
    end: new Date(start.getTime() + minutes * 60_000).toISOString(),
    allDay: false,
    recurring: false,
    rrule: null,
    attendees: [],
    organizer: null,
    alarms: [],
    ...extra,
  }
}

const EVENTS = [
  ev('Standup', new Date(2026, 10, 10, 9, 0), 15),
  ev('Meeting', new Date(2026, 10, 10, 15, 0)),
  ev('Gym', new Date(2026, 10, 10, 17, 30)),
]

function ok(data: unknown) {
  return { stdout: JSON.stringify({ ok: true, data }) + '\n', stderr: '', code: 0 }
}

describe('calendar backend', () => {
  let core: any
  let handlers: Record<string, (payload?: any) => Promise<any>>
  let publicChannels: Set<string>
  let listEvents: RawEvent[]

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
    listEvents = EVENTS
    ;({ core, handlers, publicChannels } = createMockCore())
    core.i18n.t = (key: string, vars?: Record<string, unknown>) =>
      vars ? `${key} ${JSON.stringify(vars)}` : key
    core.i18n.locale = 'tr'
    core.shell.exec.mockImplementation(async (_cmd: string, args: string[]) => {
      const cmd = args[3]
      if (cmd === 'list') return ok({ sources: SOURCES, events: listEvents })
      if (cmd === 'sources') return ok(SOURCES)
      return ok({ uid: 'new-uid' })
    })
    register(core)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  const bridgeCalls = (cmd?: string) =>
    core.shell.exec.mock.calls.filter((c: any[]) => !cmd || c[1][3] === cmd)

  it('registers as tool and provider', () => {
    expect(core.registry.registerTool).toHaveBeenCalledWith({ name: 'calendar' })
    expect(core.registry.registerProvider).toHaveBeenCalledWith({ name: 'calendar' })
  })

  it('exposes exactly the manifest public channels; writes stay private', () => {
    expect(publicChannels).toEqual(new Set(manifest.ipc.public))
    for (const ch of ['create', 'update', 'delete', 'move', 'list', 'takeDraft'])
      expect(publicChannels.has(ch)).toBe(false)
  })

  it('runs the bridge positionally through python3 -I -c', async () => {
    await handlers.list({ from: '2026-11-01T00:00:00Z', to: '2026-12-01T00:00:00Z' })
    expect(core.shell.exec).toHaveBeenCalledWith(
      'python3',
      [
        '-I',
        '-c',
        EDS_SCRIPT,
        'list',
        '--from',
        '2026-11-01T00:00:00Z',
        '--to',
        '2026-12-01T00:00:00Z',
      ],
      { maxBuffer: expect.any(Number) }
    )
  })

  it('list passes the --source filter and returns sources + events', async () => {
    const res = await handlers.list({ from: 'a', to: 'b', source: 'birthdays' })
    expect(bridgeCalls('list').at(-1)[1].slice(4)).toEqual([
      '--from',
      'a',
      '--to',
      'b',
      '--source',
      'birthdays',
    ])
    expect(res.sources).toHaveLength(2)
    expect(res.events).toHaveLength(3)
  })

  it('maps a missing python3 to a missing-deps error', async () => {
    core.shell.exec.mockRejectedValue(Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }))
    await expect(handlers.list({ from: 'a', to: 'b' })).rejects.toThrow('[missing-deps]')
  })

  it('surfaces bridge error codes', async () => {
    core.shell.exec.mockResolvedValue({
      stdout: JSON.stringify({ ok: false, error: 'read-only', message: 'nope' }),
      code: 0,
    })
    await expect(
      handlers.create({
        source: 'birthdays',
        summary: 'x',
        start: '2026-11-12',
        end: '2026-11-13',
        allDay: true,
        location: '',
        description: '',
        alarmMin: 0,
      })
    ).rejects.toThrow('[read-only] nope')
  })

  describe('writes', () => {
    const input = {
      source: 'system-calendar',
      summary: 'Dentist',
      start: '2026-11-11T11:00:00.000Z',
      end: '2026-11-11T12:00:00.000Z',
      allDay: false,
      location: '',
      description: '',
      alarmMin: 15,
    }

    it('create sends the JSON payload as one argument', async () => {
      expect(await handlers.create(input)).toEqual({ uid: 'new-uid' })
      const call = bridgeCalls('create')[0]
      expect(JSON.parse(call[1][4])).toEqual(input)
      expect(call[1]).toHaveLength(5)
    })

    it('update / delete / move forward their payloads', async () => {
      await handlers.update({ ...input, uid: 'u', rid: 'r', mode: 'this' })
      await handlers.delete({ source: 's', uid: 'u', rid: 'r', mode: 'all' })
      await handlers.move({ source: 's', uid: 'u', target: 't' })
      expect(JSON.parse(bridgeCalls('update')[0][1][4])).toMatchObject({ uid: 'u', mode: 'this' })
      expect(JSON.parse(bridgeCalls('delete')[0][1][4])).toEqual({
        source: 's',
        uid: 'u',
        rid: 'r',
        mode: 'all',
      })
      expect(JSON.parse(bridgeCalls('move')[0][1][4])).toEqual({
        source: 's',
        uid: 'u',
        target: 't',
      })
    })

    it('rejects malformed write payloads without spawning', async () => {
      const before = bridgeCalls().length
      await expect(handlers.create({ summary: 'x' })).rejects.toThrow('[bad-args]')
      await expect(handlers.delete({ source: 's' })).rejects.toThrow('[bad-args]')
      await expect(handlers.update({ ...input, mode: 'sometimes', uid: 'u' })).rejects.toThrow(
        '[bad-args]'
      )
      expect(bridgeCalls().length).toBe(before)
    })

    it('invalidates the upcoming cache after a write', async () => {
      await handlers.eval({ text: 'today' })
      const lists = bridgeCalls('list').length
      await handlers.eval({ text: 'today' })
      expect(bridgeCalls('list').length).toBe(lists)
      await handlers.delete({ source: 's', uid: 'u', mode: 'all' })
      await handlers.eval({ text: 'today' })
      expect(bridgeCalls('list').length).toBe(lists + 1)
    })
  })

  describe('eval', () => {
    it('shows a today card for calendar keywords', async () => {
      const res = await handlers.eval({ text: 'bugün' })
      expect(res.items).toHaveLength(1)
      const card = res.items[0]
      expect(card.id).toBe('com.nuxy.calendar')
      expect(card.value).toBe('09:00 Standup · 15:00 Meeting · 17:30 Gym')
      expect(card.title).toContain('provider.todayTitle')
      expect(card.execute).toEqual({ channel: 'open', payload: {} })
    })

    it('says there is nothing today', async () => {
      listEvents = []
      await handlers.refresh()
      const res = await handlers.eval({ text: 'takvim' })
      expect(res.items[0].value).toBe('provider.noEventsToday')
    })

    it('limits the card to four events and counts the rest', async () => {
      listEvents = [9, 10, 11, 12, 13, 14].map((h) => ev(`E${h}`, new Date(2026, 10, 10, h, 0)))
      await handlers.refresh()
      const res = await handlers.eval({ text: 'today' })
      expect(res.items[0].value).toBe(
        '09:00 E9 · 10:00 E10 · 11:00 E11 · 12:00 E12 · provider.more {"count":2}'
      )
    })

    it('offers "Add to calendar" for a dated sentence', async () => {
      const res = await handlers.eval({ text: 'yarın 14:00 dişçi' })
      expect(res.items).toHaveLength(1)
      const item = res.items[0]
      expect(item.title).toBe('provider.addTitle')
      expect(item.value).toBe('dişçi — day.tomorrow 14:00–15:00')
      // An action, so it renders as a row (with the result card zone left for the agenda).
      expect(item.display).toBe('row')
      expect(item.subtitle).toBe('dişçi — day.tomorrow 14:00–15:00')
      expect(item.icon).toBe('calendar')
      expect(item.execute).toEqual({ channel: 'compose', payload: { text: 'yarın 14:00 dişçi' } })
      expect(bridgeCalls('list')).toHaveLength(1) // only the startup warm-up
    })

    it('ignores text without a date, durations and empty queries', async () => {
      expect((await handlers.eval({ text: 'dentist' })).items).toEqual([])
      expect((await handlers.eval({ text: '10dk çay' })).items).toEqual([])
      expect((await handlers.eval({ text: '' })).items).toEqual([])
    })

    it('offers the package install when EDS is missing', async () => {
      core.shell.exec.mockResolvedValue({
        stdout: JSON.stringify({ ok: false, error: 'missing-deps' }),
        code: 0,
      })
      await handlers.refresh()
      const res = await handlers.eval({ text: 'calendar' })
      expect(res.items[0].execute).toEqual({ channel: 'installDeps', payload: {} })
      expect(res.items[0].value).toBe('provider.missingDeps')
    })

    it('glance shows the next timed event from the cache', async () => {
      const res = await handlers.eval({ text: '', glance: true })
      expect(res.items).toEqual([
        expect.objectContaining({
          id: 'com.nuxy.calendar',
          title: 'glance.next {"time":"15:00","title":"Meeting"}',
          glanceShort: '15:00',
          execute: { channel: 'open', payload: {} },
        }),
      ])
    })

    it('glance is empty when nothing is coming up', async () => {
      listEvents = [ev('Past', new Date(2026, 10, 10, 8, 0))]
      await handlers.refresh()
      expect((await handlers.eval({ text: '', glance: true })).items).toEqual([])
    })

    it('reuses the cache within its TTL and refreshes after it', async () => {
      await handlers.eval({ text: 'today' })
      const n = bridgeCalls('list').length
      await handlers.eval({ text: 'today' })
      expect(bridgeCalls('list').length).toBe(n)
      vi.setSystemTime(NOW.getTime() + CACHE_TTL_MS + 1)
      await handlers.eval({ text: 'today' })
      expect(bridgeCalls('list').length).toBe(n + 1)
    })
  })

  describe('omnibar entry points', () => {
    it('open opens the tool', async () => {
      expect(await handlers.open({})).toEqual({ toolId: 'com.nuxy.calendar', query: '' })
    })

    it('compose stores a draft the tool takes once', async () => {
      expect(await handlers.compose({ text: 'yarın 14:00 dişçi 1s' })).toEqual({
        toolId: 'com.nuxy.calendar',
        query: '',
      })
      const draft = await handlers.takeDraft()
      expect(draft).toMatchObject({ title: 'dişçi', allDay: false })
      expect(new Date(draft.start)).toEqual(new Date(2026, 10, 11, 14, 0))
      expect(await handlers.takeDraft()).toBeNull()
    })

    it('compose without a parsable draft just opens the tool', async () => {
      await handlers.compose({ text: 'nothing here' })
      expect(await handlers.takeDraft()).toBeNull()
    })

    it('installDeps opens the Package Manager', async () => {
      expect(await handlers.installDeps({})).toEqual({
        toolId: 'com.nuxy.packages',
        query: 'evolution-data-server, python-gobject',
      })
    })

    it('openMap opens an OpenStreetMap search', async () => {
      await handlers.openMap({ location: 'Kadıköy, İstanbul' })
      expect(core.shell.open).toHaveBeenCalledWith(
        'https://www.openstreetmap.org/search?query=Kad%C4%B1k%C3%B6y%2C%20%C4%B0stanbul'
      )
      await expect(handlers.openMap({ location: ' ' })).rejects.toThrow()
    })

    it('prefs returns settings with defaults', async () => {
      expect(await handlers.prefs()).toEqual({
        weekStart: 1,
        defaultDuration: 60,
        defaultReminder: 15,
        defaultCalendar: '',
      })
      core.settings.read.mockImplementation(async (key: string) =>
        key === 'weekStart' ? 'sunday' : key === 'defaultReminder' ? '0' : null
      )
      expect(await handlers.prefs()).toMatchObject({ weekStart: 0, defaultReminder: 0 })
    })
  })
})
