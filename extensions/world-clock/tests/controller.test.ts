/* cspell:disable -- city names, station codes and Turkish fixtures. */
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
    events: { on: vi.fn(() => () => {}) },
  })
  return h
})

vi.mock('@nuxyorg/core', async () => {
  const actual = await vi.importActual<typeof import('@nuxyorg/core')>('@nuxyorg/core')
  return (await hoisted).createNuxyCoreMock(actual as Record<string, unknown>)
})

import { computeMenuActions, flattenTranslations, flattenShellActions } from '@nuxyorg/core'
import type { ShellAction } from '@nuxyorg/core'
import { WorldClockController, SEARCH_DEBOUNCE_MS, TICK_MS } from '../controller.ts'
import type { ListResult, SavedCity, City } from '../types.ts'
import enLocale from '../locales/en.json'
import { GWEATHER_PACKAGES } from '../utils/gweather.ts'

const en = flattenTranslations(enLocale)

const city = (name: string, tz: string, code: string, addedAt: number): SavedCity => ({
  id: `${code}|${name}`,
  name,
  tz,
  code,
  coords: [0, 0],
  source: 'gweather',
  addedAt,
})
const TOKYO = city('Tokyo', 'Asia/Tokyo', 'RJTI', 2)
const NY = city('New York', 'America/New_York', 'KNYC', 1)
const LONDON: City = {
  id: 'EGWU|London',
  name: 'London',
  tz: 'Europe/London',
  code: 'EGWU',
  source: 'gweather',
}

let calls: Array<{ channel: string; payload: any }>
let list: ListResult

function result(cities: SavedCity[]): ListResult {
  return {
    cities,
    localTz: 'Europe/Istanbul',
    gweather: true,
    gnome: { available: true, sync: true },
    hour12: false,
  }
}

function action(
  c: WorldClockController,
  key: string,
  modifiers: string[] = []
): ShellAction | undefined {
  return flattenShellActions(c.getKeyActions()).find(
    (a) =>
      a.key === key &&
      (a.modifiers ?? []).join() === modifiers.join() &&
      (a.activeOn ? a.activeOn() : true)
  )
}

async function press(c: WorldClockController, key: string, modifiers: string[] = []) {
  const a = action(c, key, modifiers)
  if (!a) throw new Error(`no active action for ${modifiers.join('+')}${key}`)
  await a.handler!()
  await vi.advanceTimersByTimeAsync(0)
}

async function release(key: string): Promise<void> {
  windowKey('keyup', key)
  await vi.advanceTimersByTimeAsync(0)
}

describe('WorldClockController', () => {
  let c: WorldClockController
  let writeText: ReturnType<typeof vi.fn>

  beforeEach(async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(Date.UTC(2026, 10, 10, 11, 32)))
    calls = []
    list = result([TOKYO, NY])
    const ipcInvoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    ipcInvoke.mockImplementation(async (_ext: string, channel: string, payload?: any) => {
      if (channel === 'getExtensionTranslations') {
        return { success: true, data: { locale: 'en', dir: 'ltr', translations: en } }
      }
      calls.push({ channel, payload })
      if (channel === 'list' || channel === 'refresh') return { success: true, data: list }
      if (channel === 'search') return { success: true, data: { cities: [LONDON, TOKYO] } }
      if (channel === 'add') {
        list = result([...list.cities, { ...LONDON, addedAt: 3 }])
        return { success: true, data: list }
      }
      if (channel === 'remove') {
        list = result(list.cities.filter((x) => !payload.ids.includes(x.id)))
        return { success: true, data: list }
      }
      if (channel === 'reorder') {
        const byId = new Map(list.cities.map((x) => [x.id, x]))
        list = result(payload.ids.map((id: string) => byId.get(id)))
        return { success: true, data: list }
      }
      return { success: false, error: 'unknown' }
    })
    writeText = vi.fn(async () => {})
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    ;(window as any).UI = { toast: vi.fn() }
    ;(window.addEventListener as unknown as ReturnType<typeof vi.fn>).mockClear?.()
    ;(window.core!.shell!.controlOmniBar as ReturnType<typeof vi.fn>).mockClear()
    c = new WorldClockController(() => {})
    c.connect()
    await vi.advanceTimersByTimeAsync(0)
  })

  afterEach(() => {
    c.disconnect()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  const names = () => c.rows.map((r) => r.name)
  const query = async (q: string) => {
    c.setQuery(q)
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS)
  }

  it('lists local time pinned first, then saved cities', () => {
    expect(names()).toEqual(['Istanbul', 'Tokyo', 'New York'])
    expect(c.rows[0].kind).toBe('local')
    expect(c.view(c.rows[1]).time).toBe('20:32')
    expect(c.view(c.rows[1]).diff).toBe('+6 hours')
    expect(c.summary).toBe('2 cities')
  })

  it('ticks every second while open, and stops when closed', async () => {
    const before = c.state.now
    await vi.advanceTimersByTimeAsync(TICK_MS)
    expect(c.state.now).toBe(before + TICK_MS)
    c.disconnect()
    const frozen = c.state.now
    await vi.advanceTimersByTimeAsync(TICK_MS * 3)
    expect(c.state.now).toBe(frozen)
    c = new WorldClockController(() => {})
    c.connect()
  })

  it('sorts with @sort tokens and offers them in Ctrl+K', async () => {
    await query('@sort:name')
    expect(names()).toEqual(['Istanbul', 'New York', 'Tokyo'])
    await query('@sort:offset')
    expect(names()).toEqual(['Istanbul', 'New York', 'Tokyo'])
    await query('@sort:added')
    expect(names()).toEqual(['Istanbul', 'New York', 'Tokyo'])
    const sort = c.getKeyActions().find((a) => a.id === 'world-clock-sort')!
    const byName = sort.children!.find((a) => a.id === 'world-clock-sort-name')!
    expect(byName.checked).toBe(false)
    byName.handler!()
    expect(window.core!.shell!.controlOmniBar).toHaveBeenCalledWith({
      type: 'set',
      value: '@sort:name',
    })
  })

  it('free text filters saved cities and searches cities to add (stale answers dropped)', async () => {
    c.setQuery('lon')
    c.setQuery('lond')
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS)
    expect(calls.filter((x) => x.channel === 'search')).toEqual([
      { channel: 'search', payload: { query: 'lond' } },
    ])
    expect(c.rows.map((r) => [r.kind, r.name])).toEqual([['add', 'London']])
    await press(c, 'Enter')
    expect(calls.at(-1)).toEqual({ channel: 'add', payload: { id: 'EGWU|London' } })
    expect(window.core!.shell!.controlOmniBar).toHaveBeenCalledWith({ type: 'set', value: '' })
  })

  it('meeting planner: typed time shows every city with working-hours classes', async () => {
    await query('15:00')
    expect(c.plannerHeader).toBe('Meeting planner · 15:00 Istanbul')
    const views = c.rows.map((r) => [r.name, c.view(r).time, c.view(r).work])
    expect(views).toEqual([
      ['Istanbul', '15:00', 'work'],
      ['Tokyo', '21:00', 'edge'],
      ['New York', '07:00', 'edge'],
    ])
    expect(calls.some((x) => x.channel === 'search')).toBe(false)
    await press(c, 'Enter')
    expect(writeText).toHaveBeenCalledWith('15:00 Istanbul = 21:00 Tokyo = 07:00 New York')
  })

  it('planner source can be a saved city', async () => {
    await query('tokyo 09:00')
    expect(c.plannerText).toBe('09:00 Tokyo = 03:00 Istanbul = 19:00 New York')
  })

  it('Enter copies the selected city time', async () => {
    await press(c, 'ArrowDown')
    await press(c, 'ArrowDown')
    await press(c, 'Enter')
    expect(writeText).toHaveBeenCalledWith('Tokyo 20:32')
  })

  it('multi-select: Space, Ctrl+A, Esc and the header count', async () => {
    await press(c, 'ArrowDown')
    await press(c, 'ArrowDown')
    await press(c, ' ')
    expect(c.state.checked).toEqual(['RJTI|Tokyo'])
    expect(c.summary).toBe('2 cities · 1 selected')
    await press(c, 'a', ['ctrl'])
    expect(c.state.checked).toEqual(['RJTI|Tokyo', 'KNYC|New York'])
    await press(c, 'Enter')
    expect(writeText).toHaveBeenCalledWith('Tokyo 20:32\nNew York 06:32')
    await press(c, 'Escape')
    expect(c.state.checked).toEqual([])
  })

  it('→ enters an overflowing detail panel; ↑↓ scroll it, Esc returns, another row resets', async () => {
    c.detailPanel.setEl({
      scrollHeight: 900,
      clientHeight: 200,
      scrollTop: 0,
    } as unknown as HTMLElement)
    await press(c, 'ArrowDown')
    await press(c, 'ArrowRight')
    expect(c.state.detailFocused).toBe(true)
    expect(action(c, 'ArrowDown')!.id).toBe('world-clock-detail-scroll-pos')
    expect(action(c, 'Escape')!.id).toBe('world-clock-detail-escape')
    await press(c, 'Escape')
    expect(c.state.detailFocused).toBe(false)
    expect(action(c, 'ArrowDown')!.id).toBe('world-clock-navigate-pos')
    await press(c, 'ArrowRight')
    c.setQuery('tok')
    expect(c.state.detailFocused).toBe(false)
  })

  it('list focus rule: the omnibar has focus and no row is selected on open', () => {
    expect(c.state.selectedIndex).toBe(-1)
    expect(c.selected).toBeNull()
    expect(action(c, ' ')).toBeUndefined()
    expect(action(c, 'Delete')).toBeUndefined()
    expect(action(c, 'a', ['ctrl'])).toBeUndefined() // Ctrl+A selects the omnibar text
    expect(computeMenuActions(c.getKeyActions()).map((a) => a.id)).toContain(
      'world-clock-select-all'
    )
  })

  it('ArrowDown hands focus to the list, ArrowUp on the first row gives it back', async () => {
    const omni = window.core!.shell!.controlOmniBar as ReturnType<typeof vi.fn>
    await press(c, 'ArrowDown')
    expect(c.state.selectedIndex).toBe(0)
    expect(omni).toHaveBeenLastCalledWith('hide')
    await press(c, 'ArrowDown')
    expect(action(c, ' ')).toBeDefined()
    expect(action(c, 'Delete')).toBeDefined()
    await press(c, 'ArrowUp')
    await press(c, 'ArrowUp')
    expect(c.state.selectedIndex).toBe(-1)
    expect(omni).toHaveBeenLastCalledWith('show')
    expect(action(c, 'Delete')).toBeUndefined()
  })

  it('typing returns focus to the omnibar and clears the selection', async () => {
    await press(c, 'ArrowDown')
    await query('tok')
    expect(c.state.selectedIndex).toBe(-1)
    expect(window.core!.shell!.controlOmniBar).toHaveBeenLastCalledWith('show')
  })

  it('Enter from the omnibar acts on the first result once text is typed', async () => {
    expect(action(c, 'Enter')).toBeUndefined() // nothing typed, nothing selected
    await query('tok')
    expect(c.selected).toBeNull()
    await press(c, 'Enter')
    expect(writeText).toHaveBeenCalledWith('Tokyo 20:32')
  })

  it('hold Delete removes on keyup only, never the local row', async () => {
    await press(c, 'ArrowDown')
    expect(action(c, 'Delete')).toBeUndefined() // the local row
    await press(c, 'ArrowDown')
    windowKey('keydown', 'Delete')
    await press(c, 'Delete')
    expect(calls.some((x) => x.channel === 'remove')).toBe(false)
    await release('Delete')
    expect(calls.at(-1)).toEqual({ channel: 'remove', payload: { ids: ['RJTI|Tokyo'] } })
    expect(names()).toEqual(['Istanbul', 'New York'])
  })

  it('Ctrl+↑/↓ reorders saved cities in manual order only', async () => {
    await press(c, 'ArrowDown')
    await press(c, 'ArrowDown')
    await press(c, 'ArrowDown', ['ctrl'])
    expect(calls.at(-1)).toEqual({
      channel: 'reorder',
      payload: { ids: ['KNYC|New York', 'RJTI|Tokyo'] },
    })
    expect(names()).toEqual(['Istanbul', 'New York', 'Tokyo'])
    expect(c.selected?.name).toBe('Tokyo')
    await query('@sort:name')
    expect(action(c, 'ArrowUp', ['ctrl'])).toBeUndefined()
  })

  it('Ctrl+R refreshes', async () => {
    await press(c, 'r', ['ctrl'])
    expect(calls.at(-1)?.channel).toBe('refresh')
  })

  it('offers the GWeather install action only in fallback mode', async () => {
    expect(c.getKeyActions().some((a) => a.id === 'world-clock-install-gweather')).toBe(false)
    list = { ...result([TOKYO]), gweather: false }
    await press(c, 'r', ['ctrl'])
    const install = flattenShellActions(c.getKeyActions()).find(
      (a) => a.id === 'world-clock-install-gweather'
    )
    install!.handler!()
    expect(window.core!.shell!.openTool).toHaveBeenCalledWith(
      'com.nuxy.packages',
      GWEATHER_PACKAGES
    )
  })

  it('keeps stale data on a failed refresh', async () => {
    const ipcInvoke = window.core!.ipc!.invoke as ReturnType<typeof vi.fn>
    ipcInvoke.mockImplementationOnce(async () => ({ success: false, error: 'boom' }))
    c.refresh()
    await vi.advanceTimersByTimeAsync(0)
    expect(c.state.error).toBeTruthy()
    expect(names()).toEqual(['Istanbul', 'Tokyo', 'New York'])
  })
})

describe('GWEATHER_PACKAGES', () => {
  it('is a comma-separated package list for the Package Manager', () => {
    expect(GWEATHER_PACKAGES).toBe('libgweather-4, python-gobject')
  })
})
