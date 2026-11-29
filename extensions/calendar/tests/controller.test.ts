/* cspell:disable -- Turkish/English date vocabulary and fixtures. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { windowKey } from '@nuxyorg/extension-sdk/testing'

const hoisted = vi.hoisted(async () => {
  const h = await import('@nuxyorg/extension-sdk/testing')
  h.setupDomGlobals({
    ipc: { invoke: vi.fn() },
    shell: {
      registerShellActions: vi.fn(),
      refreshShellActions: vi.fn(),
      controlOmniBar: vi.fn(),
      setSearchPlaceholder: vi.fn(),
      openTool: vi.fn(),
    },
    deeplink: { dispatch: vi.fn(async () => ({ ok: true })) },
    events: { on: vi.fn(() => () => {}) },
  })
  return h
})

vi.mock('@nuxyorg/core', async () => {
  const actual = await vi.importActual<typeof import('@nuxyorg/core')>('@nuxyorg/core')
  return (await hoisted).createNuxyCoreMock(actual as Record<string, unknown>)
})

import { flattenTranslations, flattenShellActions } from '@nuxyorg/core'
import type { ShellAction } from '@nuxyorg/core'
import { CalendarController } from '../controller.ts'
import type { RawEvent } from '../types.ts'
import enLocale from '../locales/en.json'

const enTranslations = flattenTranslations(enLocale)
const NOW = new Date(2026, 10, 10, 10, 0) // Tue 10 Nov 2026

const SOURCES = [
  { uid: 'system-calendar', name: 'Personal', color: '#62a0ea', backend: 'local', readonly: false },
  { uid: 'work', name: 'Work', color: '#ff0000', backend: 'local', readonly: false },
  { uid: 'birthdays', name: 'Birthdays', color: '#ffbe6f', backend: 'contacts', readonly: true },
]

function ev(uid: string, start: Date, extra: Partial<RawEvent> = {}): RawEvent {
  return {
    uid,
    rid: null,
    source: 'system-calendar',
    summary: uid,
    location: '',
    description: '',
    start: start.toISOString(),
    end: new Date(start.getTime() + 3_600_000).toISOString(),
    allDay: false,
    recurring: false,
    rrule: null,
    attendees: [],
    organizer: null,
    alarms: [],
    ...extra,
  }
}

const EVENTS: RawEvent[] = [
  ev('Meeting', new Date(2026, 10, 10, 15, 0), { location: 'Office' }),
  ev('Gym', new Date(2026, 10, 11, 18, 0), {
    rid: '20261111T150000Z',
    recurring: true,
    rrule: 'FREQ=WEEKLY',
  }),
  ev('Ayşe', new Date(2026, 10, 12), {
    source: 'birthdays',
    allDay: true,
    start: '2026-11-12',
    end: '2026-11-13',
  }),
  ev('Dentist', new Date(2026, 10, 20, 9, 0)),
]

let calls: Array<{ channel: string; payload: any }>
let impls: Record<string, (payload: any) => unknown>

function all(c: CalendarController): ShellAction[] {
  return flattenShellActions(c.getKeyActions())
}

function action(c: CalendarController, key: string, modifiers: string[] = []) {
  return all(c).find(
    (a) =>
      a.key === key &&
      (a.modifiers ?? []).join() === modifiers.join() &&
      (a.activeOn ? a.activeOn() : true)
  )
}

async function press(c: CalendarController, key: string, modifiers: string[] = []) {
  const a = action(c, key, modifiers)
  if (!a) throw new Error(`no active action for ${modifiers.join('+')}${key}`)
  await a.handler!()
  await vi.advanceTimersByTimeAsync(0)
}

async function release(key: string): Promise<void> {
  windowKey('keyup', key)
  await vi.advanceTimersByTimeAsync(0)
}

function menu(c: CalendarController, id: string): ShellAction | undefined {
  const find = (list: ShellAction[]): ShellAction | undefined => {
    for (const a of list) {
      if (a.id === id) return a
      const hit = a.children && find(a.children)
      if (hit) return hit
    }
    return undefined
  }
  return find(c.getKeyActions().filter((a) => a.showInMenu))
}

const omnibar = () => window.core!.shell!.controlOmniBar as ReturnType<typeof vi.fn>
/** The last omnibar text set (ignores 'show' / 'hide' focus handoffs). */
const lastOmnibar = () =>
  omnibar()
    .mock.calls.map((call: unknown[]) => call[0])
    .filter((a: unknown): a is { value: string } => typeof a === 'object' && a !== null)
    .at(-1)?.value
const lastFocusCall = () =>
  omnibar()
    .mock.calls.map((call: unknown[]) => call[0])
    .filter((a: unknown) => a === 'show' || a === 'hide')
    .at(-1)
const count = (channel: string) => calls.filter((c) => c.channel === channel).length

describe('CalendarController', () => {
  let c: CalendarController

  beforeEach(async () => {
    vi.useFakeTimers({ now: NOW })
    calls = []
    impls = {
      list: (p) => {
        const from = Date.parse(p.from)
        const to = Date.parse(p.to)
        return {
          sources: SOURCES,
          events: EVENTS.filter((e) => {
            const s = e.allDay ? new Date(2026, 10, 12).getTime() : Date.parse(e.start)
            return s >= from && s < to
          }),
        }
      },
      prefs: () => ({
        weekStart: 1,
        defaultDuration: 60,
        defaultReminder: 15,
        defaultCalendar: '',
      }),
      takeDraft: () => null,
      refresh: () => undefined,
      create: () => ({ uid: 'new' }),
      update: () => ({ uid: 'u' }),
      delete: () => ({ uid: 'u' }),
      move: () => ({ uid: 'u' }),
      openMap: () => undefined,
    }
    const ipcInvoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    ipcInvoke.mockImplementation(async (_ext: string, channel: string, payload?: any) => {
      if (channel === 'getExtensionTranslations') {
        return { success: true, data: { locale: 'en', dir: 'ltr', translations: enTranslations } }
      }
      calls.push({ channel, payload })
      try {
        return { success: true, data: await impls[channel]?.(payload) }
      } catch (err) {
        return { success: false, error: (err as Error).message }
      }
    })
    ;(window as any).UI = { toast: vi.fn() }
    ;(window.addEventListener as unknown as ReturnType<typeof vi.fn>).mockClear?.()
    omnibar().mockClear()
    c = new CalendarController(() => {})
    c.connect()
    await vi.advanceTimersByTimeAsync(0)
  })

  afterEach(() => {
    c.disconnect()
    vi.useRealTimers()
  })

  const titles = () => c.rows.map((r) => r.summary)

  describe('agenda', () => {
    it('loads the months the 60-day agenda covers and groups by day', () => {
      expect(count('list')).toBe(3) // Nov, Dec, Jan
      expect(titles()).toEqual(['Meeting', 'Gym', 'Ayşe', 'Dentist'])
      expect(c.groups.map((g) => g.day)).toEqual([
        '2026-11-10',
        '2026-11-11',
        '2026-11-12',
        '2026-11-20',
      ])
      expect(c.summary).toBe('4 events')
    })

    it('reads month data from the cache when the query changes', async () => {
      c.setQuery('gym')
      c.setQuery('@today')
      await vi.advanceTimersByTimeAsync(0)
      expect(count('list')).toBe(3)
      expect(titles()).toEqual(['Meeting'])
    })

    it('filters by text, @calendar and date jumps', () => {
      c.setQuery('dent')
      expect(titles()).toEqual(['Dentist'])
      c.setQuery('@calendar:Birthdays')
      expect(titles()).toEqual(['Ayşe'])
      c.setQuery('@today 12 kasım')
      expect(titles()).toEqual(['Ayşe'])
    })

    it('Enter edits writable events only', async () => {
      await press(c, 'ArrowDown')
      await press(c, 'ArrowDown') // → Gym
      await press(c, 'ArrowDown') // → Ayşe (read-only)
      expect(c.current?.summary).toBe('Ayşe')
      expect(action(c, 'Enter')).toBeUndefined()
      await press(c, 'ArrowUp')
      await press(c, 'Enter')
      expect(c.state.form?.mode).toBe('edit')
      expect(c.state.form?.values.title).toBe('Gym')
    })

    it('multi-select: Space toggles, Ctrl+A selects all, Esc clears', async () => {
      expect(action(c, ' ')).toBeUndefined() // typing first; Space belongs to the omnibar
      await press(c, 'ArrowDown')
      await press(c, ' ')
      expect(c.state.checked).toHaveLength(1)
      expect(c.summary).toBe('4 events · 1 selected')
      await press(c, 'a', ['ctrl'])
      expect(c.state.checked).toHaveLength(4)
      await press(c, 'a', ['ctrl'])
      expect(c.state.checked).toHaveLength(0)
      await press(c, ' ')
      await press(c, 'Escape')
      expect(c.state.checked).toHaveLength(0)
    })

    it('Ctrl+R reloads the months', async () => {
      await press(c, 'r', ['ctrl'])
      expect(count('list')).toBe(6)
      expect(count('refresh')).toBe(1)
      expect(titles()).toHaveLength(4) // stale rows stay while reloading
    })

    it('drops stale month answers (generation counter)', async () => {
      let resolveFirst: (v: unknown) => void = () => {}
      const original = impls.list
      impls.list = () => new Promise((r) => (resolveFirst = r))
      await press(c, 'r', ['ctrl'])
      impls.list = original
      await press(c, 'r', ['ctrl'])
      resolveFirst({ sources: SOURCES, events: [] })
      await vi.advanceTimersByTimeAsync(0)
      expect(titles()).toHaveLength(4)
    })
  })

  describe('delete', () => {
    it('Ctrl+K Delete deletes at once: no key is held, so no release to wait for', async () => {
      await press(c, 'ArrowDown') // Meeting
      menu(c, 'calendar-delete')!.handler!()
      await vi.advanceTimersByTimeAsync(0)
      expect(count('delete')).toBe(1)
    })

    it('hold Delete deletes a single event on keyup', async () => {
      await press(c, 'ArrowDown') // Meeting, listFocused
      const del = action(c, 'Delete')!
      expect(del.trigger).toBe('hold')
      windowKey('keydown', 'Delete')
      del.handler!()
      await vi.advanceTimersByTimeAsync(0)
      expect(count('delete')).toBe(0) // still held
      await release('Delete')
      expect(calls.find((x) => x.channel === 'delete')?.payload).toEqual({
        source: 'system-calendar',
        uid: 'Meeting',
        rid: null,
        mode: 'all',
      })
    })

    it('asks "this / all" for a recurring event and deletes the choice', async () => {
      await press(c, 'ArrowDown')
      await press(c, 'ArrowDown') // Gym (recurring)
      action(c, 'Delete')!.handler!()
      await release('Delete')
      expect(count('delete')).toBe(0)
      expect(c.mode).toBe('confirm')
      await press(c, 'ArrowDown')
      expect(c.state.confirm?.index).toBe(1)
      await press(c, 'ArrowUp')
      await press(c, 'Enter')
      expect(calls.find((x) => x.channel === 'delete')?.payload).toEqual({
        source: 'system-calendar',
        uid: 'Gym',
        rid: '20261111T150000Z',
        mode: 'this',
      })
    })

    it('Esc cancels the recurring choice', async () => {
      await press(c, 'ArrowDown')
      await press(c, 'ArrowDown')
      action(c, 'Delete')!.handler!()
      await release('Delete')
      await press(c, 'Escape')
      expect(c.mode).toBe('list')
      expect(count('delete')).toBe(0)
    })

    it('skips read-only events when deleting a selection', async () => {
      await press(c, 'ArrowDown')
      await press(c, 'a', ['ctrl'])
      expect(c.deletable.map((e) => e.summary)).toEqual(['Meeting', 'Gym', 'Dentist'])
    })
  })

  describe('form', () => {
    it('opens a pre-filled form from a composed draft', async () => {
      c.disconnect()
      const start = new Date(2026, 10, 11, 14, 0).getTime()
      impls.takeDraft = () => ({ title: 'dişçi', start, end: start + 3_600_000, allDay: false })
      c = new CalendarController(() => {})
      c.connect()
      await vi.advanceTimersByTimeAsync(0)
      expect(c.mode).toBe('form')
      expect(c.state.form?.values).toMatchObject({
        title: 'dişçi',
        start: '2026-11-11 14:00',
        end: '1h',
        calendar: 'system-calendar',
        reminder: 15,
      })
      expect(lastOmnibar()).toBe('dişçi')
      await press(c, 'Enter') // a second Enter saves
      expect(calls.find((x) => x.channel === 'create')?.payload).toEqual({
        source: 'system-calendar',
        summary: 'dişçi',
        start: new Date(start).toISOString(),
        end: new Date(start + 3_600_000).toISOString(),
        allDay: false,
        location: '',
        description: '',
        alarmMin: 15,
      })
      expect(c.state.form).toBeNull()
    })

    it('edits fields through the omnibar; Tab moves, the list query comes back on close', async () => {
      c.setQuery('dent')
      menu(c, 'calendar-new')!.handler!()
      expect(c.state.form?.values.title).toBe('dent')
      c.setQuery('Dentist')
      expect(c.state.form?.values.title).toBe('Dentist')
      await press(c, 'Tab')
      expect(c.formField).toBe('start')
      expect(lastOmnibar()).toBe(c.state.form?.values.start)
      c.setQuery('yarın 9:30')
      await press(c, 'Tab') // end
      c.setQuery('2h')
      expect(c.formPreview).toMatchObject({ ok: true })
      await press(c, 'Tab', ['shift'])
      expect(c.formField).toBe('start')
      await press(c, 'Escape')
      expect(c.state.form).toBeNull()
      expect(lastOmnibar()).toBe('dent')
      expect(c.state.query).toBe('dent')
    })

    it('↑↓ move between form fields too, wrapping like Tab', async () => {
      menu(c, 'calendar-new')!.handler!()
      await press(c, 'ArrowDown')
      expect(c.formField).toBe('start')
      await press(c, 'ArrowDown')
      expect(c.formField).toBe('end')
      await press(c, 'ArrowUp')
      expect(c.formField).toBe('start')
      await press(c, 'ArrowUp')
      await press(c, 'ArrowUp')
      expect(c.formField).toBe('description')
      expect(c.state.form).not.toBeNull()
    })

    it('toggles all-day with Space and cycles selects with ←→', async () => {
      menu(c, 'calendar-new')!.handler!()
      c.setQuery('Trip')
      for (let i = 0; i < 3; i++) await press(c, 'Tab') // allDay
      expect(action(c, ' ')).toBeDefined()
      expect(lastFocusCall()).toBe('hide') // a toggle takes no text: focus leaves the omnibar
      await press(c, ' ')
      expect(c.state.form?.values.allDay).toBe(true)
      expect(c.state.form?.values.start).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      await press(c, 'Tab') // calendar
      expect(lastOmnibar()).toBe('')
      expect(lastFocusCall()).toBe('show') // type-ahead goes through the omnibar
      await press(c, 'ArrowRight')
      expect(c.state.form?.values.calendar).toBe('work')
      c.setQuery('pers') // type-ahead
      expect(c.state.form?.values.calendar).toBe('system-calendar')
      await press(c, 'Tab')
      await press(c, 'Tab') // reminder
      await press(c, 'ArrowLeft')
      expect(c.state.form?.values.reminder).toBe(5)
    })

    it('Ctrl+Enter saves too; an invalid form focuses the bad field', async () => {
      menu(c, 'calendar-new')!.handler!()
      c.setQuery('')
      await press(c, 'Enter', ['ctrl'])
      expect(count('create')).toBe(0)
      expect((window as any).UI.toast).toHaveBeenCalledWith('Enter a title', { type: 'error' })
      expect(c.formField).toBe('title')
      c.setQuery('Call')
      await press(c, 'Enter', ['ctrl'])
      expect(count('create')).toBe(1)
    })

    it('saving an edited recurring occurrence asks this/all and sends origStart', async () => {
      await press(c, 'ArrowDown')
      await press(c, 'ArrowDown') // Gym
      await press(c, 'Enter')
      c.setQuery('Gym later')
      await press(c, 'Enter')
      expect(c.mode).toBe('confirm')
      await press(c, 'ArrowDown') // all
      await press(c, 'Enter')
      const payload = calls.find((x) => x.channel === 'update')?.payload
      expect(payload).toMatchObject({
        uid: 'Gym',
        rid: '20261111T150000Z',
        mode: 'all',
        summary: 'Gym later',
        origStart: new Date(2026, 10, 11, 18, 0).toISOString(),
      })
    })

    it('keeps the form open when a write fails', async () => {
      impls.create = () => {
        throw new Error('[read-only] nope')
      }
      menu(c, 'calendar-new')!.handler!()
      c.setQuery('X')
      await press(c, 'Enter')
      expect(c.mode).toBe('form')
      expect((window as any).UI.toast).toHaveBeenCalledWith('This calendar is read-only', {
        type: 'error',
      })
    })
  })

  describe('month view', () => {
    beforeEach(async () => {
      c.setQuery('@view:month')
      await vi.advanceTimersByTimeAsync(0)
    })

    it('switches view by token and loads neighbour months', () => {
      expect(c.view).toBe('month')
      expect(c.dayEvents.map((e) => e.summary)).toEqual(['Meeting'])
      expect(c.monthEvents.get('2026-11-20')?.map((e) => e.summary)).toEqual(['Dentist'])
      expect(c.monthEvents.has('2026-11-21')).toBe(false)
      expect(count('list')).toBe(4) // + October
    })

    it('counts the whole month in the summary', () => {
      expect(c.summary).toBe('4 events')
    })

    it('lists the events after the selected day as upcoming', () => {
      expect(c.upcoming.map((e) => e.summary)).toEqual(['Gym', 'Ayşe', 'Dentist'])
    })

    it('↑ in the first week of the month hands focus back to the omnibar', async () => {
      c.setQuery('@view:month 3 kasım')
      const day = c.selectedDay
      expect(day.getDate()).toBe(3)
      await press(c, 'ArrowDown')
      expect(c.state.gridFocused).toBe(true)
      await press(c, 'ArrowUp')
      expect(c.state.gridFocused).toBe(false)
      expect(c.selectedDay).toEqual(day) // the day did not move
      expect(lastFocusCall()).toBe('show')
    })

    it('arrows move days, PgDn months, a date jumps', async () => {
      expect(action(c, 'ArrowRight')).toBeUndefined() // the omnibar has focus
      await press(c, 'ArrowDown') // ↓ focuses the grid (on the selected day)
      expect(lastFocusCall()).toBe('hide')
      await press(c, 'ArrowRight')
      expect(c.dayEvents.map((e) => e.summary)).toEqual(['Gym'])
      await press(c, 'ArrowDown')
      expect(c.selectedDay).toEqual(new Date(2026, 10, 18))
      await press(c, 'PageDown')
      expect(c.selectedDay).toEqual(new Date(2026, 11, 18))
      c.setQuery('@view:month 20 kasım')
      expect(c.selectedDay).toEqual(new Date(2026, 10, 20))
    })

    it('←→ leave the omnibar caret alone while text is typed', () => {
      c.setQuery('@view:month gym')
      expect(action(c, 'ArrowLeft')).toBeUndefined()
      expect(action(c, 'ArrowDown')).toBeDefined()
    })

    it('Enter enters the day list, Enter edits, Esc goes back', async () => {
      expect(action(c, 'Enter')).toBeUndefined() // no day is highlighted yet
      await press(c, 'ArrowDown') // focus the grid on the selected day
      expect(c.state.gridFocused).toBe(true)
      await press(c, 'Enter')
      expect(c.state.dayFocus).toBe(true)
      expect(c.current?.summary).toBe('Meeting')
      await press(c, 'Escape')
      expect(c.state.dayFocus).toBe(false)
      await press(c, 'Enter')
      await press(c, 'Enter')
      expect(c.state.form?.target?.summary).toBe('Meeting')
    })

    it('Ctrl+K View menu toggles the token', () => {
      menu(c, 'calendar-view-agenda')!.handler!()
      expect(lastOmnibar()).toBe('@view:agenda')
      expect(menu(c, 'calendar-view-month')!.checked).toBe(true)
    })
  })

  describe('menus and errors', () => {
    it('puts New event first in Ctrl+K', async () => {
      const palette = c
        .getKeyActions()
        .filter((a) => a.showInMenu && (a.menuActiveOn ?? a.activeOn ?? (() => true))())
      expect(palette.length).toBeGreaterThan(1)
      expect(palette[0].id).toBe('calendar-new')
    })

    it('offers range / calendar filters and move-to for writable targets', async () => {
      menu(c, 'calendar-range-week')!.handler!()
      expect(lastOmnibar()).toBe('@week')
      menu(c, 'calendar-calendar-work')!.handler!()
      expect(lastOmnibar()).toBe('@calendar:Work')
      await press(c, 'ArrowDown')
      menu(c, 'calendar-move-work')!.handler!()
      await vi.advanceTimersByTimeAsync(0)
      expect(calls.find((x) => x.channel === 'move')?.payload).toEqual({
        source: 'system-calendar',
        uid: 'Meeting',
        target: 'work',
      })
    })

    it('opens a location in the map from Ctrl+K', async () => {
      await press(c, 'ArrowDown') // Meeting
      menu(c, 'calendar-map')!.handler!()
      await vi.advanceTimersByTimeAsync(0)
      expect(calls.find((x) => x.channel === 'openMap')?.payload).toEqual({ location: 'Office' })
    })

    it('Ctrl+M opens the location in the map and shows in the status bar', async () => {
      expect(action(c, 'm', ['ctrl'])).toBeUndefined() // nothing selected
      await press(c, 'ArrowDown') // Meeting
      const map = action(c, 'm', ['ctrl'])
      expect(map).toBeDefined()
      expect(map!.hint).toEqual(['⌃', 'M'])
      await press(c, 'm', ['ctrl'])
      expect(calls.find((x) => x.channel === 'openMap')?.payload).toEqual({ location: 'Office' })
    })

    it('shows the missing-deps state with an install action', async () => {
      c.disconnect()
      impls.list = () => {
        throw new Error('[missing-deps] python3 not found')
      }
      c = new CalendarController(() => {})
      c.connect()
      await vi.advanceTimersByTimeAsync(0)
      expect(c.mode).toBe('error')
      expect(c.state.error?.code).toBe('missing-deps')
      await press(c, 'Enter')
      expect(window.core!.shell!.openTool).toHaveBeenCalledWith(
        'com.nuxy.packages',
        'evolution-data-server, python-gobject'
      )
    })

    it('ticks the clock only while open', async () => {
      await vi.advanceTimersByTimeAsync(60_000)
      expect(c.state.now).toBeGreaterThan(NOW.getTime())
      c.disconnect()
      const now = c.state.now
      await vi.advanceTimersByTimeAsync(120_000)
      expect(c.state.now).toBe(now)
      c.connect()
    })
  })
})
