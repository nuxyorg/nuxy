// cspell:words gweather impls meteo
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
      returnToShell: vi.fn(),
    },
    window: { hide: vi.fn() },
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
import {
  WeatherController,
  SEARCH_DEBOUNCE_MS,
  DETAIL_DEBOUNCE_MS,
  TICK_MS,
} from '../controller.ts'
import type { StateResult, WeatherLocation } from '../types.ts'
import { parseForecast } from '../utils/open-meteo.ts'
import enLocale from '../locales/en.json'
import fixture from './fixtures/forecast-istanbul.json'

const enTranslations = flattenTranslations(enLocale)
const forecast = parseForecast(fixture)

const IST: WeatherLocation = { id: '41.0186,28.9647', name: 'Istanbul', lat: 41.0186, lon: 28.9647 }
const TOKYO: WeatherLocation = { id: '35.6850,139.7514', name: 'Tokyo', lat: 35.685, lon: 139.7514 }
const ANKARA: WeatherLocation = {
  id: '39.9199,32.8543',
  name: 'Ankara',
  lat: 39.9199,
  lon: 32.8543,
}

let calls: Array<{ channel: string; payload: any }>
let impls: Record<string, (payload: any) => unknown>
let locations: WeatherLocation[]

const state = (): StateResult => ({ locations, units: 'c', synced: true })

function all(c: WeatherController): ShellAction[] {
  return flattenShellActions(c.getKeyActions())
}

function action(c: WeatherController, key: string, modifiers: string[] = []) {
  return all(c).find(
    (a) =>
      a.key === key &&
      (a.modifiers ?? []).join() === modifiers.join() &&
      (a.activeOn ? a.activeOn() : true)
  )
}

async function press(c: WeatherController, key: string, modifiers: string[] = []) {
  const a = action(c, key, modifiers)
  if (!a) throw new Error(`no active action for ${modifiers.join('+')}${key}`)
  await a.handler!()
  await vi.advanceTimersByTimeAsync(0)
}

async function release(key: string): Promise<void> {
  windowKey('keyup', key)
  await vi.advanceTimersByTimeAsync(0)
}

function menu(c: WeatherController, id: string): ShellAction | undefined {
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

describe('WeatherController', () => {
  let c: WeatherController

  beforeEach(async () => {
    vi.useFakeTimers()
    calls = []
    locations = [IST, TOKYO]
    impls = {
      state: () => state(),
      forecast: () => ({ forecast, fetchedAt: 1, stale: false }),
      search: (p) => ({
        results: p.query.startsWith('an') ? [ANKARA, { ...IST, name: 'Istanbul (dup)' }] : [],
        source: 'gweather',
      }),
      add: (p) => {
        locations = [...locations, p.location]
        return state()
      },
      remove: (p) => {
        locations = locations.filter((l) => !p.ids.includes(l.id))
        return state()
      },
      move: (p) => {
        const i = locations.findIndex((l) => l.id === p.id)
        const next = [...locations]
        ;[next[i], next[i + p.delta]] = [next[i + p.delta], next[i]]
        locations = next
        return state()
      },
      setDefault: (p) => {
        const loc = locations.find((l) => l.id === p.id)!
        locations = [loc, ...locations.filter((l) => l !== loc)]
        return state()
      },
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
    ;(window.core!.shell!.controlOmniBar as ReturnType<typeof vi.fn>).mockClear()
    c = new WeatherController(() => {})
    c.connect()
    await settle()
  })

  afterEach(() => {
    c.disconnect()
    vi.useRealTimers()
  })

  async function settle(): Promise<void> {
    await vi.advanceTimersByTimeAsync(Math.max(SEARCH_DEBOUNCE_MS, DETAIL_DEBOUNCE_MS))
  }

  async function query(q: string): Promise<void> {
    c.setQuery(q)
    await settle()
  }

  const names = () => c.rows.map((r) => `${r.kind}:${r.loc.name}`)
  const count = (channel: string) => calls.filter((x) => x.channel === channel).length

  it('loads saved locations and their forecasts', () => {
    expect(names()).toEqual(['saved:Istanbul', 'saved:Tokyo'])
    expect(count('forecast')).toBe(2)
    expect(c.forecastFor(IST)?.result?.forecast.current.temp).toBe(11.5)
    expect(c.summary).toBe('2 locations')
  })

  it('filters saved locations and lists city search results under them', async () => {
    await query('to')
    expect(names()).toEqual(['saved:Tokyo'])
    await query('an')
    // the duplicate of a saved place is dropped
    expect(names()).toEqual(['result:Ankara'])
    expect(count('search')).toBe(2)
  })

  it('drops stale search responses', async () => {
    c.setQuery('an')
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS - 10)
    c.setQuery('ank')
    await settle()
    expect(calls.filter((x) => x.channel === 'search').map((x) => x.payload.query)).toEqual(['ank'])
  })

  it('loads the forecast of a selected search result', async () => {
    await query('an')
    await settle()
    expect(c.selected).toBeNull() // list focus rule: typing selects nothing
    await press(c, 'ArrowDown')
    await settle()
    expect(c.forecastFor(ANKARA)?.result).toBeTruthy()
  })

  it('Enter adds a search result and returns to the saved list, keeping tokens', async () => {
    await query('@daily an')
    await press(c, 'Enter')
    expect(calls.find((x) => x.channel === 'add')?.payload.location.name).toBe('Ankara')
    expect(window.core!.shell!.controlOmniBar).toHaveBeenCalledWith({
      type: 'set',
      value: '@daily',
    })
    expect(names()).toEqual(['saved:Istanbul', 'saved:Tokyo', 'saved:Ankara'])
    expect(c.selected?.loc.name).toBe('Ankara')
  })

  it('clicking a search result adds it (activateRow)', async () => {
    await query('an')
    const idx = c.rows.findIndex((r) => r.kind === 'result')
    expect(idx).toBeGreaterThanOrEqual(0)
    await c.activateRow(idx)
    expect(calls.find((x) => x.channel === 'add')?.payload.location.name).toBe('Ankara')
    expect(names()).toContain('saved:Ankara')
  })

  it('Open map invokes openMap for the selected location', async () => {
    await press(c, 'ArrowDown')
    const action = flattenShellActions(c.getKeyActions()).find((a) => a.id === 'weather-map')
    expect(action).toBeDefined()
    await action!.handler?.()
    expect(calls.find((x) => x.channel === 'openMap')?.payload.location).toEqual({
      lat: IST.lat,
      lon: IST.lon,
    })
  })

  it('→ focuses the forecast panel; ↑↓ scroll it; ← / Esc return to the list', () => {
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      frames.push(cb)
      return frames.length
    })
    vi.stubGlobal('cancelAnimationFrame', () => {
      frames.length = 0
    })
    const scroller = { scrollHeight: 800, clientHeight: 400, scrollTop: 0 }
    c.setDetailEl(scroller as unknown as HTMLElement)
    expect(action(c, 'ArrowRight')).toBeUndefined() // nothing selected yet
    action(c, 'ArrowDown')!.handler!()
    expect(action(c, 'PageDown')).toBeDefined()
    expect(action(c, 'ArrowRight')).toBeDefined()

    action(c, 'ArrowRight')!.handler!()
    expect(c.state.detailFocused).toBe(true)
    expect(action(c, 'ArrowDown')!.id).toBe('weather-scroll-line-pos')
    action(c, 'ArrowDown')!.handler!()
    expect(frames).toHaveLength(1)
    // Hold: second step extends the same chase, does not start another loop.
    action(c, 'ArrowDown')!.handler!()
    expect(frames).toHaveLength(1)
    frames[0]!(16)
    expect(scroller.scrollTop).toBeGreaterThan(0)

    action(c, 'Escape')!.handler!()
    expect(c.state.detailFocused).toBe(false)
    expect(action(c, 'ArrowDown')!.id).toBe('weather-navigate-pos')
  })

  it('changing the selected city resets detail scroll and focus', () => {
    vi.stubGlobal('requestAnimationFrame', () => 1)
    vi.stubGlobal('cancelAnimationFrame', () => {})
    const scroller = { scrollHeight: 800, clientHeight: 400, scrollTop: 120 }
    c.setDetailEl(scroller as unknown as HTMLElement)
    c.focusDetail()
    c.setSelectedIndex(1)
    expect(c.state.detailFocused).toBe(false)
    expect(scroller.scrollTop).toBe(0)
  })

  it('Enter makes a saved location the default', async () => {
    c.setSelectedIndex(1)
    await press(c, 'Enter')
    expect(calls.find((x) => x.channel === 'setDefault')?.payload).toEqual({ id: TOKYO.id })
    expect(names()).toEqual(['saved:Tokyo', 'saved:Istanbul'])
    expect(c.selected?.loc.name).toBe('Tokyo')
  })

  it('Ctrl+↓ / Ctrl+↑ reorder and keep the selection', async () => {
    c.setSelectedIndex(0)
    await press(c, 'ArrowDown', ['ctrl'])
    expect(names()).toEqual(['saved:Tokyo', 'saved:Istanbul'])
    expect(c.selected?.loc.name).toBe('Istanbul')
    await press(c, 'ArrowDown', ['ctrl'])
    expect(count('move')).toBe(1)
    expect(menu(c, 'weather-move-down')).toBeUndefined()
    await press(c, 'ArrowUp', ['ctrl'])
    expect(names()).toEqual(['saved:Istanbul', 'saved:Tokyo'])
  })

  it('list focus rule: nothing is selected while the omnibar has focus', () => {
    expect(c.state.selectedIndex).toBe(-1)
    expect(c.selected).toBeNull()
    const ids = computeMenuActions(c.getKeyActions()).map((a) => a.id)
    expect(ids).toContain('weather-select-all')
    expect(ids).not.toContain('weather-remove')
  })

  it('refreshes the shell actions once the saved locations load', async () => {
    const refresh = vi.mocked(window.core!.shell!.refreshShellActions)
    refresh.mockClear()
    await c.loadState()
    expect(refresh).toHaveBeenCalled()
  })

  it('Space / Delete / Ctrl+A act on rows only after ArrowDown moves into the list', async () => {
    const omni = window.core!.shell!.controlOmniBar as ReturnType<typeof vi.fn>
    expect(action(c, ' ')).toBeUndefined()
    expect(action(c, 'Delete')).toBeUndefined()
    expect(action(c, 'a', ['ctrl'])).toBeUndefined()
    await press(c, 'ArrowDown')
    expect(omni).toHaveBeenLastCalledWith('hide')
    expect(action(c, ' ')).toBeDefined()
    expect(action(c, 'Delete')).toBeDefined()
    expect(action(c, 'a', ['ctrl'])).toBeDefined()
    await press(c, 'ArrowUp')
    expect(omni).toHaveBeenLastCalledWith('show')
    expect(action(c, 'Delete')).toBeUndefined()
  })

  it('hold Delete removes on keyup', async () => {
    c.setSelectedIndex(1)
    windowKey('keydown', 'Delete')
    await press(c, 'Delete')
    expect(all(c).find((a) => a.key === 'Delete')?.trigger).toBe('hold')
    expect(count('remove')).toBe(0)
    await release('Delete')
    expect(calls.find((x) => x.channel === 'remove')?.payload).toEqual({ ids: [TOKYO.id] })
    expect(names()).toEqual(['saved:Istanbul'])
  })

  it('multi-selects with Space / Ctrl+A / Esc and removes in bulk', async () => {
    c.setSelectedIndex(0)
    await press(c, ' ')
    expect(c.state.checked).toEqual([IST.id])
    expect(c.summary).toBe('2 locations · 1 selected')
    await press(c, 'Escape')
    expect(c.state.checked).toEqual([])
    await press(c, 'a', ['ctrl'])
    expect(c.state.checked).toEqual([IST.id, TOKYO.id])
    await press(c, 'Delete')
    await release('Delete')
    expect(calls.find((x) => x.channel === 'remove')?.payload).toEqual({ ids: [IST.id, TOKYO.id] })
    expect(c.state.checked).toEqual([])
  })

  it('Ctrl+R refreshes bypassing the cache', async () => {
    await press(c, 'r', ['ctrl'])
    const forced = calls.filter((x) => x.channel === 'forecast' && x.payload.force)
    expect(forced).toHaveLength(2)
  })

  it('refreshes on a tick only while open', async () => {
    const before = count('forecast')
    await vi.advanceTimersByTimeAsync(TICK_MS)
    expect(count('forecast')).toBe(before + 2)
    c.disconnect()
    await vi.advanceTimersByTimeAsync(TICK_MS * 2)
    expect(count('forecast')).toBe(before + 2)
    c = new WeatherController(() => {})
  })

  it('keeps stale data while a refresh fails', async () => {
    impls.forecast = () => {
      throw new Error('offline')
    }
    await press(c, 'r', ['ctrl'])
    const slot = c.forecastFor(IST)!
    expect(slot.error).toBe('offline')
    expect(slot.result?.forecast.current.temp).toBe(11.5)
  })

  it('applies @units and focus tokens from the Ctrl+K menu', async () => {
    expect(c.units).toBe('c')
    await query('@units:f')
    expect(c.units).toBe('f')
    expect(menu(c, 'weather-units-f')?.checked).toBe(true)
    menu(c, 'weather-units-c')!.handler!()
    expect(window.core!.shell!.controlOmniBar).toHaveBeenLastCalledWith({
      type: 'set',
      value: '@units:c',
    })
    await query('@hourly')
    menu(c, 'weather-focus-daily')!.handler!()
    expect(window.core!.shell!.controlOmniBar).toHaveBeenLastCalledWith({
      type: 'set',
      value: '@daily',
    })
    expect(c.parsed.focus).toBe('hourly')
  })

  it('shows an error when locations cannot be loaded', async () => {
    impls.state = () => {
      throw new Error('boom')
    }
    const other = new WeatherController(() => {})
    other.connect()
    await settle()
    expect(other.state.error).toBe('boom')
    other.disconnect()
  })
})
