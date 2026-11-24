// cspell:words LTAC LTBA Meteo Türkiye cankaya gsettings gweather hava meteo yarın
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createMockCore } from '@nuxyorg/extension-sdk/testing'
import { flattenTranslations } from '@nuxyorg/core'
import { register } from '../backend.ts'
import { CACHE_TTL_MS } from '../utils/cache.ts'
import enLocale from '../locales/en.json'
import forecastFixture from './fixtures/forecast-istanbul.json'
import geocodingFixture from './fixtures/geocoding-ankara.json'
import aqiFixture from './fixtures/air-quality-istanbul.json'

const EN = flattenTranslations(enLocale) as Record<string, string>
function t(key: string, vars: Record<string, string | number> = {}, count?: number): string {
  const template =
    (count !== undefined
      ? (EN[`${key}__${count === 1 ? 'one' : 'other'}`] ?? EN[`${key}__other`])
      : undefined) ??
    EN[key] ??
    key
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m))
}

const ISTANBUL_RAW =
  "[<(uint32 2, <('Istanbul', 'LTBA', true, [(0.71500322271810779, 0.50294571860079684)], [(0.71590981654476371, 0.505529765824837)])>)>]"
const GW_ANKARA = JSON.stringify([
  {
    name: 'Ankara',
    country: 'Turkey',
    lat: 40.116667,
    lon: 32.983333,
    tz: 'Europe/Istanbul',
    variant:
      "(uint32 2, <('Ankara', 'LTAC', true, [(0.70016792407615602, 0.57566775913169888)], [(0.70016792407615602, 0.57566775913169888)])>)",
  },
])

// Tue 10 Nov 2026 22:20 (the fixture was captured at 22:15 Istanbul time)
const NOW = new Date(2026, 10, 10, 22, 20).getTime()

function enoent(): Error {
  return Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' })
}

function jsonResponse(body: unknown, ok = true, status = 200) {
  return { ok, status, json: async () => body }
}

describe('weather backend', () => {
  let core: any
  let handlers: Record<string, (payload?: any) => Promise<any>>
  let publicChannels: Set<string>
  let storage: Record<string, unknown>
  let settings: Record<string, unknown>
  let gnome: string | null
  let gnomeUnit: string
  let gweather: string | Error
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    storage = {}
    settings = {}
    gnome = ISTANBUL_RAW
    gnomeUnit = "'default'"
    gweather = GW_ANKARA
    fetchMock = vi.fn(async (url: string) => {
      if (url.includes('geocoding')) return jsonResponse(geocodingFixture)
      if (url.includes('air-quality')) return jsonResponse(aqiFixture)
      return jsonResponse(forecastFixture)
    })
    vi.stubGlobal('fetch', fetchMock)
    ;({ core, handlers, publicChannels } = createMockCore())
    core.i18n.t = vi.fn(t)
    core.i18n.locale = 'en'
    core.storage.read.mockImplementation(async (f: string) => storage[f] ?? null)
    core.storage.write.mockImplementation(async (f: string, d: unknown) => {
      storage[f] = JSON.parse(JSON.stringify(d))
    })
    core.settings.read.mockImplementation(async (k: string) => settings[k] ?? null)
    core.shell.exec.mockImplementation(async (cmd: string, args: string[]) => {
      if (cmd === 'gsettings') {
        if (gnome === null) throw enoent()
        if (args[0] === 'get' && args[1] === 'org.gnome.Weather') return { stdout: gnome, code: 0 }
        if (args[0] === 'get' && args[1] === 'org.gnome.GWeather4')
          return { stdout: gnomeUnit, code: 0 }
        if (args[0] === 'set') return { stdout: '', code: 0 }
      }
      if (cmd === 'python3') {
        if (gweather instanceof Error) throw gweather
        return { stdout: gweather, code: 0 }
      }
      return { stdout: '', stderr: 'unexpected', code: 1 }
    })
    register(core)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  const gsettingsSets = () =>
    core.shell.exec.mock.calls.filter((c: any[]) => c[0] === 'gsettings' && c[1][0] === 'set')
  const forecastFetches = () =>
    fetchMock.mock.calls.filter((c: any[]) => String(c[0]).includes('https://api.open-meteo.com/'))

  it('registers a tool and a provider with public eval/open only', () => {
    expect(core.registry.registerTool).toHaveBeenCalledWith({ name: 'weather' })
    expect(core.registry.registerProvider).toHaveBeenCalledWith({ name: 'weather' })
    expect([...publicChannels].sort()).toEqual(['eval', 'weather:open'])
  })

  describe('state', () => {
    it('reads GNOME Weather locations and resolves units', async () => {
      const res = await handlers.state()
      expect(res.synced).toBe(true)
      expect(res.units).toBe('c')
      expect(res.locations.map((l: any) => l.name)).toEqual(['Istanbul'])
      expect(storage['locations.json']).toHaveLength(1)
    })

    it('honours the units setting and the GNOME unit', async () => {
      gnomeUnit = "'fahrenheit'"
      expect((await handlers.state()).units).toBe('f')
      settings.units = 'c'
      expect((await handlers.state()).units).toBe('c')
    })

    it('falls back to stored locations without gsettings', async () => {
      gnome = null
      storage['locations.json'] = [{ id: '1,2', name: 'Kyoto', lat: 1, lon: 2 }]
      const res = await handlers.state()
      expect(res.locations.map((l: any) => l.name)).toEqual(['Kyoto'])
      expect(res.synced).toBe(false)
    })

    it('uses stored locations when sync is off', async () => {
      settings.syncWithGnomeWeather = false
      storage['locations.json'] = [{ id: '1,2', name: 'Kyoto', lat: 1, lon: 2 }]
      const res = await handlers.state()
      expect(res.locations.map((l: any) => l.name)).toEqual(['Kyoto'])
      expect(res.synced).toBe(false)
    })
  })

  describe('editing locations', () => {
    const ankara = { id: '39.9199,32.8543', name: 'Ankara', lat: 39.91987, lon: 32.85427 }

    it('adds, reorders, sets default and removes, writing back to GNOME', async () => {
      let res = await handlers.add({ location: ankara })
      expect(res.locations.map((l: any) => l.name)).toEqual(['Istanbul', 'Ankara'])
      const set = gsettingsSets().at(-1)
      expect(set[1].slice(0, 3)).toEqual(['set', 'org.gnome.Weather', 'locations'])
      expect(set[1][3]).toContain("'Istanbul', 'LTBA', true")
      expect(set[1][3]).toContain("<(uint32 2, <('Ankara', '', false, [(")

      // adding the same place again is a no-op
      res = await handlers.add({ location: ankara })
      expect(res.locations).toHaveLength(2)

      res = await handlers.setDefault({ id: ankara.id })
      expect(res.locations.map((l: any) => l.name)).toEqual(['Ankara', 'Istanbul'])
      res = await handlers.move({ id: ankara.id, delta: 1 })
      expect(res.locations.map((l: any) => l.name)).toEqual(['Istanbul', 'Ankara'])
      res = await handlers.move({ id: ankara.id, delta: 1 })
      expect(res.locations.map((l: any) => l.name)).toEqual(['Istanbul', 'Ankara'])

      res = await handlers.remove({ ids: [ankara.id, 'unknown'] })
      expect(res.locations.map((l: any) => l.name)).toEqual(['Istanbul'])
      expect(gsettingsSets().at(-1)[1][3]).toBe(ISTANBUL_RAW)
      expect(storage['locations.json']).toHaveLength(1)
    })

    it('does not touch gsettings when sync is off', async () => {
      settings.syncWithGnomeWeather = false
      await handlers.add({ location: ankara })
      expect(gsettingsSets()).toHaveLength(0)
      expect(storage['locations.json']).toHaveLength(2)
    })

    it('rejects invalid payloads', async () => {
      await expect(handlers.add({ location: { name: 'x' } })).rejects.toThrow()
      await expect(handlers.move({ id: 'x' })).rejects.toThrow()
    })
  })

  describe('forecast', () => {
    const istanbul = { lat: 41.018611, lon: 28.964722 }

    it('fetches with only coordinates and caches for 15 minutes', async () => {
      const a = await handlers.forecast({ location: istanbul })
      expect(a.stale).toBe(false)
      expect(a.forecast.current.temp).toBe(11.5)
      expect(a.forecast.current.pressure).toBe(1013.2)
      expect(a.forecast.airQuality?.european).toBe(29)
      expect(forecastFetches()).toHaveLength(1)
      expect(String(forecastFetches()[0][0])).toContain('latitude=41.02&longitude=28.96')
      expect(fetchMock.mock.calls.some((c) => String(c[0]).includes('air-quality'))).toBe(true)

      await handlers.forecast({ location: istanbul })
      expect(forecastFetches()).toHaveLength(1)

      vi.setSystemTime(NOW + CACHE_TTL_MS)
      await handlers.forecast({ location: istanbul })
      expect(forecastFetches()).toHaveLength(2)
      expect(storage['cache.json']).toBeTruthy()
    })

    it('bypasses the cache with force (Ctrl+R)', async () => {
      await handlers.forecast({ location: istanbul })
      await handlers.forecast({ location: istanbul, force: true })
      expect(forecastFetches()).toHaveLength(2)
    })

    it('keeps the forecast when air quality fails', async () => {
      fetchMock.mockImplementation(async (url: string) => {
        if (url.includes('air-quality')) throw new TypeError('aqi down')
        return jsonResponse(forecastFixture)
      })
      const res = await handlers.forecast({ location: istanbul })
      expect(res.forecast.current.temp).toBe(11.5)
      expect(res.forecast.airQuality).toBeUndefined()
    })

    it('opens the location on OpenStreetMap', async () => {
      const res = await handlers.openMap({ location: istanbul })
      expect(res).toEqual({ ok: true })
      expect(core.shell.open).toHaveBeenCalledWith(
        'https://www.openstreetmap.org/?mlat=41.02&mlon=28.96#map=11/41.02/28.96'
      )
    })

    it('serves stale data when offline', async () => {
      await handlers.forecast({ location: istanbul })
      fetchMock.mockRejectedValue(new TypeError('fetch failed'))
      vi.setSystemTime(NOW + CACHE_TTL_MS * 3)
      const res = await handlers.forecast({ location: istanbul })
      expect(res.stale).toBe(true)
      expect(res.error).toBe('fetch failed')
      expect(res.fetchedAt).toBe(NOW)
    })

    it('reports HTTP errors when nothing is cached', async () => {
      fetchMock.mockResolvedValue(jsonResponse({ error: true, reason: 'Invalid' }, false, 400))
      await expect(handlers.forecast({ location: istanbul })).rejects.toThrow(/400|Invalid/)
      await expect(handlers.forecast({})).rejects.toThrow()
    })

    it('loads the cache from storage after a restart', async () => {
      await handlers.forecast({ location: istanbul })
      const saved = storage['cache.json']
      ;({ core, handlers } = createMockCore())
      core.storage.read.mockImplementation(async (f: string) => (f === 'cache.json' ? saved : null))
      register(core)
      await handlers.forecast({ location: istanbul })
      expect(forecastFetches()).toHaveLength(1)
    })
  })

  describe('search', () => {
    it('uses GWeather first', async () => {
      const res = await handlers.search({ query: 'ank' })
      expect(res.source).toBe('gweather')
      expect(res.results[0].name).toBe('Ankara')
      expect(res.results[0].variant).toContain('LTAC')
      const call = core.shell.exec.mock.calls.find((c: any[]) => c[0] === 'python3')
      expect(call[1].slice(-2)).toEqual(['--', 'ank'])
    })

    it('falls back to Open-Meteo geocoding without GWeather or matches', async () => {
      gweather = enoent()
      let res = await handlers.search({ query: 'ankara' })
      expect(res.source).toBe('open-meteo')
      expect(res.results[0]).toMatchObject({ name: 'Ankara', country: 'Ankara, Turkey' })
      gweather = '[]'
      res = await handlers.search({ query: 'cankaya' })
      expect(res.source).toBe('open-meteo')
    })

    it('ignores short queries', async () => {
      expect(await handlers.search({ query: ' a ' })).toEqual({ results: [], source: 'none' })
    })
  })

  describe('eval (inline card)', () => {
    it('ignores non-weather text', async () => {
      expect(await handlers.eval({ text: 'ankara' })).toEqual({ items: [] })
      expect(forecastFetches()).toHaveLength(0)
    })

    it('shows the default location for "hava"', async () => {
      const { items } = await handlers.eval({ text: 'hava' })
      expect(items).toHaveLength(1)
      expect(items[0]).toMatchObject({
        id: 'com.nuxy.weather',
        value: 'Istanbul 12°',
        title: 'Overcast · H 14° / L 10°',
        icon: 'cloud',
        execute: { channel: 'weather:open', payload: { query: '' } },
      })
    })

    it('shows another city and a given day', async () => {
      const { items } = await handlers.eval({ text: 'ankara hava yarın' })
      expect(items[0].value).toBe('Ankara 18° / 12°')
      expect(items[0].title).toBe('Wednesday · Overcast · H 18° / L 12° · 13%')
      expect(items[0].execute.payload).toEqual({ query: 'Ankara' })
    })

    it('marks stale cards', async () => {
      await handlers.eval({ text: 'weather' })
      fetchMock.mockRejectedValue(new TypeError('offline'))
      vi.setSystemTime(NOW + CACHE_TTL_MS + 1)
      const { items } = await handlers.eval({ text: 'weather' })
      expect(items[0].title).toMatch(/· stale$/)
    })

    it('returns nothing when the forecast cannot be loaded', async () => {
      fetchMock.mockRejectedValue(new TypeError('offline'))
      expect(await handlers.eval({ text: 'weather' })).toEqual({ items: [] })
    })

    it('opens the tool with the city', async () => {
      expect(await handlers['weather:open']({ query: 'Ankara' })).toEqual({
        toolId: 'com.nuxy.weather',
        query: 'Ankara',
      })
    })
  })

  describe('eval (glance)', () => {
    it('answers from the cache only and warms it in the background', async () => {
      expect(await handlers.eval({ text: '', glance: true })).toEqual({ items: [] })
      await vi.waitFor(() => expect(forecastFetches()).toHaveLength(1))
      await vi.advanceTimersByTimeAsync(0)
      const { items } = await handlers.eval({ text: '', glance: true })
      expect(items).toEqual([
        expect.objectContaining({
          id: 'com.nuxy.weather',
          title: 'Istanbul 12°',
          glanceShort: '12°',
          subtitle: 'Overcast · H 14° / L 10°',
          icon: 'cloud',
        }),
      ])
      expect(forecastFetches()).toHaveLength(1)
    })
  })
})
