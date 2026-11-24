// cspell:words gsettings gvariant gweather meteo precip
import type { CoreContext } from '@nuxyorg/extension-sdk'
import type {
  AddPayload,
  EvalPayload,
  Forecast,
  ForecastCache,
  ForecastPayload,
  ForecastResult,
  MovePayload,
  OpenPayload,
  OpenToolResult,
  RemovePayload,
  SearchPayload,
  SearchResult,
  SetDefaultPayload,
  StateResult,
  TempUnit,
  UnitsSetting,
  WeatherEvalItem,
  WeatherLocation,
} from './types.ts'
import { cacheKey, isFresh, pruneCache, resolveForecast } from './utils/cache.ts'
import {
  formatTemp,
  formatWeekday,
  locationId,
  matchesLocation,
  osmMapUrl,
  resolveAutoUnits,
} from './utils/format.ts'
import { parseGnomeLocations, serializeGnomeLocations } from './utils/gvariant.ts'
import { gweatherArgs, parseGWeatherOutput } from './utils/gweather.ts'
import {
  airQualityUrl,
  forecastUrl,
  geocodingUrl,
  parseAirQuality,
  parseForecast,
  parseGeocoding,
} from './utils/open-meteo.ts'
import { parseInlineQuery } from './utils/query.ts'
import { wmoInfo } from './utils/wmo.ts'

const EXT_ID = 'com.nuxy.weather'
const LOCATIONS_FILE = 'locations.json'
const CACHE_FILE = 'cache.json'
const FETCH_TIMEOUT_MS = 10_000
/** The glance row shows cached data up to this old (it never waits for the network). */
const GLANCE_MAX_AGE_MS = 3 * 60 * 60 * 1000
const MIN_SEARCH_LENGTH = 2

export function register(core: CoreContext): void {
  core.registry.registerTool({ name: 'weather' })
  core.registry.registerProvider({ name: 'weather' })

  const t = (key: string, vars?: Record<string, string | number>, count?: number): string =>
    core.i18n.t(key, vars, count)

  let locations: WeatherLocation[] | null = null
  let gnomeAvailable = false
  let cache: ForecastCache | null = null
  const inflight = new Map<string, Promise<ForecastResult>>()
  const geocodeMemo = new Map<string, WeatherLocation | null>()

  // ── Settings ──────────────────────────────────────────────────────────────

  async function syncEnabled(): Promise<boolean> {
    return (await core.settings.read<boolean>('syncWithGnomeWeather')) ?? true
  }

  async function gsettings(args: string[]): Promise<string | null> {
    try {
      const res = await core.shell.exec('gsettings', args)
      return res.code === 0 ? res.stdout.trim() : null
    } catch {
      return null
    }
  }

  async function resolveUnits(): Promise<TempUnit> {
    const setting = (await core.settings.read<UnitsSetting>('units')) ?? 'auto'
    if (setting === 'c' || setting === 'f') return setting
    const gnomeUnit = await gsettings(['get', 'org.gnome.GWeather4', 'temperature-unit'])
    return resolveAutoUnits(gnomeUnit?.replace(/'/g, '') ?? null, core.i18n.locale)
  }

  // ── Locations ─────────────────────────────────────────────────────────────

  async function loadLocations(): Promise<WeatherLocation[]> {
    const sync = await syncEnabled()
    const stored = (await core.storage.read<WeatherLocation[]>(LOCATIONS_FILE)) ?? null
    const raw = await gsettings(['get', 'org.gnome.Weather', 'locations'])
    const gnome = raw === null ? null : parseGnomeLocations(raw)
    gnomeAvailable = gnome !== null
    let list: WeatherLocation[]
    if (sync && gnome !== null) {
      list = gnome
      await core.storage.write(LOCATIONS_FILE, list)
    } else {
      // Unsynced: our own list, seeded once from GNOME Weather.
      list = stored ?? gnome ?? []
    }
    locations = list
    return list
  }

  async function currentLocations(): Promise<WeatherLocation[]> {
    return locations ?? (await loadLocations())
  }

  async function saveLocations(list: WeatherLocation[]): Promise<void> {
    locations = list
    await core.storage.write(LOCATIONS_FILE, list)
    if (gnomeAvailable && (await syncEnabled())) {
      const ok = await gsettings([
        'set',
        'org.gnome.Weather',
        'locations',
        serializeGnomeLocations(list),
      ])
      if (ok === null) core.logger.warn('weather: could not write org.gnome.Weather locations')
    }
  }

  async function stateResult(): Promise<StateResult> {
    const list = await currentLocations()
    return {
      locations: list,
      units: await resolveUnits(),
      synced: gnomeAvailable && (await syncEnabled()),
    }
  }

  function findIndex(list: WeatherLocation[], id: unknown): number {
    if (typeof id !== 'string') throw new Error('Missing location id')
    return list.findIndex((l) => l.id === id)
  }

  // ── Forecast ──────────────────────────────────────────────────────────────

  async function loadCache(): Promise<ForecastCache> {
    if (!cache) cache = (await core.storage.read<ForecastCache>(CACHE_FILE)) ?? {}
    return cache
  }

  async function fetchJson(url: string): Promise<unknown> {
    const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
    const body = (await res.json().catch(() => null)) as { reason?: string } | null
    if (!res.ok)
      throw new Error(body?.reason ? `HTTP ${res.status}: ${body.reason}` : `HTTP ${res.status}`)
    return body
  }

  async function fetchForecast(lat: number, lon: number): Promise<Forecast> {
    const [forecastJson, aqiJson] = await Promise.all([
      fetchJson(forecastUrl(lat, lon)),
      fetchJson(airQualityUrl(lat, lon)).catch(() => null),
    ])
    const forecast = parseForecast(forecastJson)
    const airQuality = aqiJson ? parseAirQuality(aqiJson) : null
    if (airQuality) forecast.airQuality = airQuality
    return forecast
  }

  async function getForecast(lat: number, lon: number, force = false): Promise<ForecastResult> {
    const key = cacheKey(lat, lon)
    const pending = inflight.get(key)
    if (pending && !force) return pending
    const run = (async () => {
      const store = await loadCache()
      const { result, entry } = await resolveForecast(store[key], Date.now(), force, () =>
        fetchForecast(lat, lon)
      )
      if (entry) {
        cache = pruneCache({ ...store, [key]: entry })
        await core.storage.write(CACHE_FILE, cache)
      }
      return result
    })()
    inflight.set(key, run)
    try {
      return await run
    } finally {
      if (inflight.get(key) === run) inflight.delete(key)
    }
  }

  // ── City search ───────────────────────────────────────────────────────────

  async function searchGWeather(query: string): Promise<WeatherLocation[] | null> {
    try {
      const res = await core.shell.exec('python3', gweatherArgs(query), { maxBuffer: 1024 * 1024 })
      if (res.code !== 0) return null
      return parseGWeatherOutput(res.stdout)
    } catch {
      return null
    }
  }

  async function searchCities(query: string): Promise<SearchResult> {
    const q = query.trim()
    if (q.length < MIN_SEARCH_LENGTH) return { results: [], source: 'none' }
    const local = await searchGWeather(q)
    if (local && local.length > 0) return { results: local, source: 'gweather' }
    const results = parseGeocoding(await fetchJson(geocodingUrl(q, core.i18n.locale)))
    return { results, source: 'open-meteo' }
  }

  async function geocodeOne(query: string): Promise<WeatherLocation | null> {
    const key = query.trim().toLowerCase()
    if (geocodeMemo.has(key)) return geocodeMemo.get(key) ?? null
    const { results } = await searchCities(query)
    const hit = results[0] ?? null
    geocodeMemo.set(key, hit)
    return hit
  }

  // ── Inline card & glance ──────────────────────────────────────────────────

  function describe(code: number, isDay: boolean): { desc: string; icon: string } {
    const info = wmoInfo(code, isDay)
    return { desc: t(`wmo.${info.key}`), icon: info.icon }
  }

  async function glanceItems(): Promise<{ items: WeatherEvalItem[] }> {
    const loc = (await currentLocations())[0]
    if (!loc) return { items: [] }
    const entry = (await loadCache())[cacheKey(loc.lat, loc.lon)]
    const now = Date.now()
    if (!isFresh(entry, now)) {
      void getForecast(loc.lat, loc.lon).catch((err) =>
        core.logger.silly('weather: glance refresh failed', { err: String(err) })
      )
    }
    if (!entry || now - entry.fetchedAt > GLANCE_MAX_AGE_MS) return { items: [] }
    const units = await resolveUnits()
    const { current, daily } = entry.forecast
    const { desc, icon } = describe(current.code, current.isDay)
    const today = daily[0]
    return {
      items: [
        {
          id: EXT_ID,
          title: `${loc.name} ${formatTemp(current.temp, units)}`,
          glanceShort: formatTemp(current.temp, units),
          subtitle: today
            ? t('glance.subtitle', {
                desc,
                max: formatTemp(today.max, units),
                min: formatTemp(today.min, units),
              })
            : desc,
          icon,
        },
      ],
    }
  }

  async function resolveCity(
    city: string
  ): Promise<{ loc: WeatherLocation; isDefault: boolean } | null> {
    const list = await currentLocations()
    if (!city) return list[0] ? { loc: list[0], isDefault: true } : null
    const saved = list.find((l) => matchesLocation(l, city))
    if (saved) return { loc: saved, isDefault: saved === list[0] }
    const found = await geocodeOne(city)
    return found ? { loc: found, isDefault: false } : null
  }

  async function cardItems(text: string): Promise<{ items: WeatherEvalItem[] }> {
    const parsed = parseInlineQuery(text, new Date())
    if (!parsed) return { items: [] }
    try {
      const target = await resolveCity(parsed.city)
      if (!target) return { items: [] }
      const { loc, isDefault } = target
      const [result, units] = await Promise.all([getForecast(loc.lat, loc.lon), resolveUnits()])
      const { forecast } = result
      const todayIdx = Math.max(
        0,
        forecast.daily.findIndex((d) => d.date === forecast.current.time.slice(0, 10))
      )
      const day = forecast.daily[todayIdx + parsed.dayOffset]
      if (!day) return { items: [] }
      const temp = (c: number) => formatTemp(c, units)
      let value: string
      let title: string
      let icon: string
      if (parsed.dayOffset === 0) {
        const d = describe(forecast.current.code, forecast.current.isDay)
        icon = d.icon
        value = `${loc.name} ${temp(forecast.current.temp)}`
        title = t('card.today', { desc: d.desc, max: temp(day.max), min: temp(day.min) })
      } else {
        const d = describe(day.code, true)
        icon = d.icon
        value = `${loc.name} ${temp(day.max)} / ${temp(day.min)}`
        title = t('card.day', {
          day: formatWeekday(day.date, core.i18n.locale, 'long'),
          desc: d.desc,
          max: temp(day.max),
          min: temp(day.min),
          precip: Math.round(day.precipProb),
        })
      }
      if (result.stale) title = `${title} · ${t('card.stale')}`
      return {
        items: [
          {
            id: EXT_ID,
            title,
            value,
            icon,
            confidence: 0.9,
            execute: { channel: 'weather:open', payload: { query: isDefault ? '' : loc.name } },
          },
        ],
      }
    } catch (err) {
      core.logger.warn('weather: inline card failed', { err: String(err) })
      return { items: [] }
    }
  }

  // ── IPC ───────────────────────────────────────────────────────────────────

  core.ipc.handle(
    'eval',
    async (payload: unknown): Promise<{ items: WeatherEvalItem[] }> => {
      const p = (payload ?? {}) as EvalPayload
      if (p.glance) return glanceItems()
      return cardItems(p.text ?? '')
    },
    { expose: 'public' }
  )

  core.ipc.handle(
    'weather:open',
    async (payload: unknown): Promise<OpenToolResult> => {
      const query = (payload as OpenPayload | null)?.query
      return { toolId: EXT_ID, query: typeof query === 'string' ? query : '' }
    },
    { expose: 'public' }
  )

  core.ipc.handle('state', async (): Promise<StateResult> => {
    // Reload each time the tool opens, to pick up changes made in GNOME Weather.
    await loadLocations()
    return stateResult()
  })

  core.ipc.handle('forecast', async (payload: unknown): Promise<ForecastResult> => {
    const p = (payload ?? {}) as ForecastPayload
    const lat = p.location?.lat
    const lon = p.location?.lon
    if (typeof lat !== 'number' || typeof lon !== 'number') throw new Error('Missing coordinates')
    return getForecast(lat, lon, p.force === true)
  })

  core.ipc.handle('search', async (payload: unknown): Promise<SearchResult> => {
    return searchCities(String((payload as SearchPayload | null)?.query ?? ''))
  })

  core.ipc.handle('add', async (payload: unknown): Promise<StateResult> => {
    const loc = (payload as AddPayload | null)?.location
    if (
      !loc ||
      typeof loc.name !== 'string' ||
      typeof loc.lat !== 'number' ||
      typeof loc.lon !== 'number'
    ) {
      throw new Error('Invalid location')
    }
    const list = await currentLocations()
    const id = locationId(loc.lat, loc.lon)
    if (!list.some((l) => l.id === id)) {
      const clean: WeatherLocation = {
        id,
        name: loc.name,
        lat: loc.lat,
        lon: loc.lon,
        ...(loc.country ? { country: loc.country } : {}),
        ...(loc.timezone ? { timezone: loc.timezone } : {}),
        ...(loc.variant ? { variant: loc.variant } : {}),
      }
      await saveLocations([...list, clean])
    }
    return stateResult()
  })

  core.ipc.handle('remove', async (payload: unknown): Promise<StateResult> => {
    const ids = (payload as RemovePayload | null)?.ids
    if (!Array.isArray(ids)) throw new Error('Missing ids')
    const list = await currentLocations()
    const next = list.filter((l) => !ids.includes(l.id))
    if (next.length !== list.length) await saveLocations(next)
    return stateResult()
  })

  core.ipc.handle('move', async (payload: unknown): Promise<StateResult> => {
    const p = (payload ?? {}) as MovePayload
    if (p.delta !== 1 && p.delta !== -1) throw new Error('delta must be 1 or -1')
    const list = [...(await currentLocations())]
    const from = findIndex(list, p.id)
    const to = from + p.delta
    if (from >= 0 && to >= 0 && to < list.length) {
      ;[list[from], list[to]] = [list[to], list[from]]
      await saveLocations(list)
    }
    return stateResult()
  })

  core.ipc.handle('setDefault', async (payload: unknown): Promise<StateResult> => {
    const list = await currentLocations()
    const idx = findIndex(list, (payload as SetDefaultPayload | null)?.id)
    if (idx > 0) await saveLocations([list[idx], ...list.slice(0, idx), ...list.slice(idx + 1)])
    return stateResult()
  })

  core.ipc.handle('openMap', async (payload: unknown): Promise<{ ok: true }> => {
    const loc = (payload as { location?: Pick<WeatherLocation, 'lat' | 'lon'> } | null)?.location
    if (typeof loc?.lat !== 'number' || typeof loc?.lon !== 'number') {
      throw new Error('Missing coordinates')
    }
    await core.shell.open(osmMapUrl(loc.lat, loc.lon))
    return { ok: true }
  })
}
