/* cspell:disable */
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
    },
    events: { on: vi.fn(() => () => {}) },
  })
  return h
})

vi.mock('@nuxyorg/core', async () => {
  const actual = await vi.importActual<typeof import('@nuxyorg/core')>('@nuxyorg/core')
  return (await hoisted).createNuxyCoreMock(actual as Record<string, unknown>)
})

import { computeMenuActions, flattenShellActions, flattenTranslations } from '@nuxyorg/core'
import type { ShellAction } from '@nuxyorg/core'
import { RemindersController, TICK_MS } from '../controller.ts'
import type { Reminder } from '../types.ts'
import enLocale from '../locales/en.json'

const enTranslations = flattenTranslations(enLocale)
const NOW = new Date(2026, 10, 10, 14, 0).getTime()
const MIN = 60_000

let data: Reminder[]
let calls: Array<{ channel: string; payload: any }>

function reminders(): Reminder[] {
  return [
    { id: 'tea', text: 'tea', dueAt: NOW + 10 * MIN, createdAt: NOW - MIN },
    { id: 'bill', text: 'pay bill', dueAt: NOW + 60 * MIN, createdAt: NOW - 2 * MIN },
    { id: 'old', text: 'old', dueAt: NOW - 60 * MIN, createdAt: 0, firedAt: NOW - 60 * MIN },
  ]
}

const omni = () => window.core!.shell!.controlOmniBar as ReturnType<typeof vi.fn>
const all = (c: RemindersController): ShellAction[] => flattenShellActions(c.getKeyActions())
const action = (c: RemindersController, id: string) => {
  const a = all(c).find((x) => x.id === id)
  if (!a) throw new Error(`no action ${id}`)
  return a
}
const key = (c: RemindersController, k: string) =>
  all(c).find((a) => a.key === k && !a.modifiers?.length && (a.activeOn ? a.activeOn() : true))

async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0)
}

describe('RemindersController', () => {
  let c: RemindersController

  beforeEach(async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    data = reminders()
    calls = []
    omni().mockReset()
    const ipcInvoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    ipcInvoke.mockImplementation(async (_ext: string, channel: string, payload?: any) => {
      if (channel === 'getExtensionTranslations') {
        return { success: true, data: { locale: 'en', dir: 'ltr', translations: enTranslations } }
      }
      calls.push({ channel, payload })
      if (channel === 'list') return { success: true, data: { reminders: data } }
      if (channel === 'create') {
        const reminder = { id: 'new', text: 'çay', dueAt: NOW + 10 * MIN, createdAt: NOW }
        data = [...data, reminder]
        return { success: true, data: { reminder, hide: true } }
      }
      if (channel === 'delete') return { success: true, data: { removed: payload.ids.length } }
      if (channel === 'clearDone') return { success: true, data: { removed: 1 } }
      if (channel === 'snooze') return { success: true, data: { reminders: [] } }
      return { success: true, data: undefined }
    })
    ;(window as any).UI = { toast: vi.fn() }
    c = new RemindersController(() => {})
    c.connect()
    await settle()
  })

  afterEach(() => {
    c.disconnect()
    vi.useRealTimers()
  })

  it('→ enters an overflowing detail panel; ↑↓ scroll it, Esc returns, another row resets', () => {
    c.detailPanel.setEl({
      scrollHeight: 900,
      clientHeight: 200,
      scrollTop: 0,
    } as unknown as HTMLElement)
    c.setSelectedIndex(0)
    key(c, 'ArrowRight')!.handler!()
    expect(c.state.detailFocused).toBe(true)
    expect(key(c, 'ArrowDown')!.id).toBe('reminders-detail-scroll-pos')
    expect(key(c, 'Escape')!.id).toBe('reminders-detail-escape')
    key(c, 'Escape')!.handler!()
    expect(c.state.detailFocused).toBe(false)
    expect(key(c, 'ArrowDown')!.id).toBe('reminders-navigate-pos')
    key(c, 'ArrowRight')!.handler!()
    c.setSelectedIndex(1)
    expect(c.state.detailFocused).toBe(false)
  })

  it('loads active reminders sorted by time remaining', () => {
    expect(c.rows.map((r) => r.id)).toEqual(['tea', 'bill'])
    expect(c.summary).toBe('2 reminders')
    expect(c.remaining(c.rows[0])).toBe('10m')
  })

  it('ticks the countdown every second', async () => {
    await vi.advanceTimersByTimeAsync(TICK_MS * 5)
    expect(c.state.now).toBe(NOW + 5000)
    expect(c.remaining(c.rows[0])).toBe('9m')
  })

  it('reloads after a reminder comes due', async () => {
    const before = calls.filter((x) => x.channel === 'list').length
    await vi.advanceTimersByTimeAsync(10 * MIN + 2 * TICK_MS)
    expect(calls.filter((x) => x.channel === 'list').length).toBeGreaterThan(before)
  })

  it('filters with tokens', () => {
    c.setQuery('@done')
    expect(c.rows.map((r) => r.id)).toEqual(['old'])
    c.setQuery('bill')
    expect(c.rows.map((r) => r.id)).toEqual(['bill'])
  })

  it('Ctrl+K token entries toggle tokens in the omnibar', () => {
    action(c, 'reminders-show-done').handler!()
    expect(omni()).toHaveBeenLastCalledWith({ type: 'set', value: '@done' })
    c.setQuery('@done')
    expect(action(c, 'reminders-show-done').checked).toBe(true)
  })

  it('Enter creates the typed reminder and keeps filter tokens', async () => {
    c.setQuery('@today 10dk çay')
    expect(c.candidate).toMatchObject({ text: 'çay' })
    expect(c.rows.length).toBe(2)
    await key(c, 'Enter')!.handler!()
    await settle()
    expect(calls).toContainEqual({ channel: 'create', payload: { text: '10dk çay' } })
    expect(omni()).toHaveBeenCalledWith({ type: 'set', value: '@today' })
    expect(c.selected?.id).toBe('new')
  })

  it('Enter on a row opens the edit form, the omnibar edits fields, Enter saves', async () => {
    key(c, 'ArrowDown')!.handler!()
    key(c, 'ArrowDown')!.handler!()
    expect(c.selected?.id).toBe('bill')
    key(c, 'Enter')!.handler!()
    expect(c.state.edit).toMatchObject({ id: 'bill', field: 0, text: 'pay bill' })
    expect(omni()).toHaveBeenCalledWith('show') // the form's fields live in the omnibar
    expect(omni()).toHaveBeenLastCalledWith({ type: 'set', value: 'pay bill' })
    c.setQuery('pay the bill')
    key(c, 'ArrowDown')!.handler!()
    expect(c.state.edit?.field).toBe(1)
    expect(omni()).toHaveBeenLastCalledWith({ type: 'set', value: '2026-11-10 15:00' })
    c.setQuery('yarın 9:00')
    expect(c.whenPreview?.dueAt).toBe(new Date(2026, 10, 11, 9).getTime())
    expect(c.rows.map((r) => r.id)).toEqual(['tea', 'bill'])
    await key(c, 'Enter')!.handler!()
    await settle()
    expect(calls).toContainEqual({
      channel: 'update',
      payload: { id: 'bill', text: 'pay the bill', when: 'yarın 9:00' },
    })
    expect(c.state.edit).toBeNull()
    expect(omni()).toHaveBeenCalledWith({ type: 'set', value: '' })
    expect(omni()).toHaveBeenLastCalledWith('hide') // back on the edited row
  })

  it('claims Backspace only while the edit form is open', () => {
    const backspace = () => action(c, 'reminders-edit-backspace')
    expect(backspace().activeOn!()).toBe(false)
    expect(backspace().hint).toBeUndefined()
    expect(backspace().showInMenu).toBeFalsy()
    key(c, 'ArrowDown')!.handler!()
    key(c, 'Enter')!.handler!()
    c.setQuery('')
    expect(backspace().modifiers).toBeUndefined()
    expect(backspace().activeOn!()).toBe(true)
    backspace().handler!()
    expect(c.state.edit).not.toBeNull()
    key(c, 'Escape')!.handler!()
    expect(backspace().activeOn!()).toBe(false)
  })

  it('does not save an unparseable time; Escape cancels', async () => {
    key(c, 'ArrowDown')!.handler!()
    key(c, 'Enter')!.handler!()
    key(c, 'ArrowDown')!.handler!()
    c.setQuery('whenever')
    expect(c.whenPreview).toBeNull()
    await key(c, 'Enter')!.handler!()
    expect(calls.some((x) => x.channel === 'update')).toBe(false)
    key(c, 'Escape')!.handler!()
    expect(c.state.edit).toBeNull()
  })

  it('multi-selects with Space and Ctrl+A', () => {
    key(c, 'ArrowDown')!.handler!()
    key(c, ' ')!.handler!()
    expect(c.state.checked).toEqual(['tea'])
    expect(c.summary).toBe('2 reminders · 1 selected')
    action(c, 'reminders-select-all').handler!()
    expect(c.state.checked).toEqual(['tea', 'bill'])
    key(c, 'Escape')!.handler!()
    expect(c.state.checked).toEqual([])
  })

  it('list focus rule: nothing is selected while the omnibar has focus', () => {
    expect(c.state.selectedIndex).toBe(-1)
    expect(c.selected).toBeNull()
    const ids = computeMenuActions(c.getKeyActions()).map((a) => a.id)
    expect(ids).not.toContain('reminders-delete')
  })

  it('Space / Delete act on rows only after ArrowDown moves into the list', () => {
    expect(key(c, ' ')).toBeUndefined()
    expect(key(c, 'Delete')).toBeUndefined()
    key(c, 'ArrowDown')!.handler!()
    expect(omni()).toHaveBeenLastCalledWith('hide')
    expect(key(c, ' ')).toBeDefined()
    expect(key(c, 'Delete')).toBeDefined()
    c.setQuery('x') // typing returns focus to the omnibar
    expect(c.state.selectedIndex).toBe(-1)
    expect(omni()).toHaveBeenLastCalledWith('show')
    expect(key(c, 'Delete')).toBeUndefined()
  })

  it('hold-Delete deletes the targets only after the key is released', async () => {
    key(c, 'ArrowDown')!.handler!()
    key(c, 'ArrowDown')!.handler!()
    const del = action(c, 'reminders-delete')
    expect(del.trigger).toBe('hold')
    windowKey('keydown', 'Delete')
    del.handler!()
    await settle()
    expect(calls.some((x) => x.channel === 'delete')).toBe(false)
    windowKey('keyup', 'Delete')
    await settle()
    expect(calls).toContainEqual({ channel: 'delete', payload: { ids: ['bill'] } })
  })

  it('snoozes checked rows from Ctrl+K', async () => {
    c.toggleAll()
    action(c, 'reminders-snooze-10').handler!()
    await settle()
    expect(calls).toContainEqual({
      channel: 'snooze',
      payload: { ids: ['tea', 'bill'], minutes: 10 },
    })
  })

  it('clears completed reminders from Ctrl+K', async () => {
    action(c, 'reminders-clear-done').handler!()
    await settle()
    expect(calls.some((x) => x.channel === 'clearDone')).toBe(true)
  })

  it('a notification deeplink selects the reminder, widening the filter if needed', () => {
    expect(c.applyDeeplink('reminder/old')).toBe(true)
    expect(c.state.query).toBe('@all')
    expect(omni()).toHaveBeenCalledWith({ type: 'set', value: '@all' })
    expect(c.selected?.id).toBe('old')
    expect(omni()).toHaveBeenLastCalledWith('hide') // the list has focus
    expect(c.applyDeeplink('settings')).toBe(false)
  })
})
