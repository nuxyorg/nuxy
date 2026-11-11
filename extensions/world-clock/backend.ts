// cspell:words gsettings gvariant gweather GWEATHER
import type { CoreContext } from '@nuxyorg/extension-sdk'
import type { City, EvalPayload, EvalResult, ListResult, SavedCity, SearchResult } from './types.ts'
import { CityIndex, builtinCities, cityKey } from './utils/cities.ts'
import { parseWorldClocks, serializeWorldClocks } from './utils/gvariant.ts'
import { GWEATHER_SCRIPT, matchGnomeLocation, parseGWeatherOutput } from './utils/gweather.ts'
import { parseInlineQuery } from './utils/query.ts'
import { buildCard, glanceItems, type CardContext } from './utils/cards.ts'
import { systemTimeZone } from './utils/tz.ts'

const STORE_FILE = 'cities.json'
const CATALOG_FILE = 'catalog.json'
const CATALOG_VERSION = 1
const CLOCKS_SCHEMA = 'org.gnome.clocks'
const CLOCKS_KEY = 'world-clocks'
const HELPER_MAX_BUFFER = 32 * 1024 * 1024

interface Catalog {
  cities: City[]
  gweather: boolean
}

interface StoredCities {
  cities: SavedCity[]
}

interface GnomeState {
  available: boolean
  /** Normalized (re-serialized) value last read or written, to skip no-op writes. */
  value: string
}

export function register(core: CoreContext): void {
  core.registry.registerTool({ name: 'world-clock' })
  core.registry.registerProvider({ name: 'world-clock' })

  let catalogPromise: Promise<Catalog> | null = null
  let saved: SavedCity[] | null = null
  let gnome: GnomeState = { available: false, value: '' }
  let indexCache: { key: string; catalog: Catalog; index: CityIndex } | null = null

  async function exec(cmd: string, args: string[], maxBuffer?: number) {
    try {
      return await core.shell.exec(cmd, args, maxBuffer ? { maxBuffer } : undefined)
    } catch (err) {
      return { stdout: '', stderr: err instanceof Error ? err.message : String(err), code: 127 }
    }
  }

  // ── City catalog (GWeather, else built-in) ────────────────────────────────

  async function runHelper(): Promise<City[] | null> {
    const res = await exec('python3', ['-I', '-c', GWEATHER_SCRIPT, 'all'], HELPER_MAX_BUFFER)
    if (res.code !== 0) {
      core.logger.warn('world-clock: GWeather helper unavailable', {
        code: res.code,
        stderr: res.stderr,
      })
      return null
    }
    const cities = parseGWeatherOutput(res.stdout)
    return cities && cities.length > 0 ? cities : null
  }

  async function buildCatalog(useCache: boolean): Promise<Catalog> {
    if (useCache) {
      const cached = await core.storage
        .read<{ version: number; cities: City[] }>(CATALOG_FILE)
        .catch(() => null)
      if (
        cached?.version === CATALOG_VERSION &&
        Array.isArray(cached.cities) &&
        cached.cities.length
      ) {
        return { cities: [...cached.cities, ...builtinCities()], gweather: true }
      }
    }
    const cities = await runHelper()
    if (cities) {
      await core.storage
        .write(CATALOG_FILE, { version: CATALOG_VERSION, cities })
        .catch((err: unknown) => core.logger.warn('world-clock: catalog cache write failed', err))
      return { cities: [...cities, ...builtinCities()], gweather: true }
    }
    return { cities: builtinCities(), gweather: false }
  }

  function loadCatalog(force = false): Promise<Catalog> {
    if (force || !catalogPromise) {
      catalogPromise = buildCatalog(!force)
    }
    return catalogPromise
  }

  async function getIndex(): Promise<CityIndex> {
    const cat = await loadCatalog()
    const ids = (saved ?? []).map((c) => c.id)
    const key = ids.join('\n')
    if (indexCache && indexCache.catalog === cat && indexCache.key === key) return indexCache.index
    // Saved cities are searchable even when the catalog lacks them (e.g. fallback mode).
    const index = new CityIndex([...(saved ?? []), ...cat.cities], new Set(ids))
    indexCache = { key, catalog: cat, index }
    return index
  }

  // ── Saved list + GNOME Clocks sync ────────────────────────────────────────

  async function syncEnabled(): Promise<boolean> {
    return (await core.settings.read<boolean>('syncWithGnomeClocks').catch(() => null)) ?? true
  }

  async function readGnome(): Promise<{
    available: boolean
    entries: ReturnType<typeof parseWorldClocks>
  }> {
    const res = await exec('gsettings', ['get', CLOCKS_SCHEMA, CLOCKS_KEY])
    if (res.code !== 0) {
      gnome = { available: false, value: '' }
      return { available: false, entries: [] }
    }
    const entries = parseWorldClocks(res.stdout)
    gnome = { available: true, value: serializeWorldClocks(entries) }
    return { available: true, entries }
  }

  async function readStored(): Promise<SavedCity[]> {
    const stored = await core.storage.read<StoredCities>(STORE_FILE).catch(() => null)
    return Array.isArray(stored?.cities) ? stored.cities : []
  }

  async function loadSaved(): Promise<SavedCity[]> {
    const stored = await readStored()
    let list = stored
    if (await syncEnabled()) {
      const g = await readGnome()
      if (g.available) {
        const cat = await loadCatalog()
        const now = Date.now()
        const fromGnome: SavedCity[] = []
        for (const entry of g.entries) {
          const known = stored.find((s) => s.code === entry.code && s.name === entry.name)
          const base = known ?? matchGnomeLocation(entry, cat.cities)
          if (!base) {
            core.logger.warn(`world-clock: no time zone for GNOME Clocks city ${entry.name}`)
            continue
          }
          const city: SavedCity = {
            ...base,
            name: entry.name,
            code: entry.code,
            coords: entry.coords,
            parentCoords: entry.parentCoords,
            id: cityKey({ name: entry.name, tz: base.tz, code: entry.code }),
            source: base.source,
            addedAt: known?.addedAt ?? now,
          }
          if (!fromGnome.some((c) => c.id === city.id)) fromGnome.push(city)
        }
        // Cities GNOME cannot store (no station code) stay Nuxy-only.
        const nuxyOnly = stored.filter((s) => !s.code && !fromGnome.some((c) => c.id === s.id))
        list = [...fromGnome, ...nuxyOnly]
        if (JSON.stringify(list) !== JSON.stringify(stored)) {
          await core.storage.write<StoredCities>(STORE_FILE, { cities: list })
        }
      }
    }
    saved = list
    return list
  }

  async function persist(list: SavedCity[]): Promise<void> {
    saved = list
    await core.storage.write<StoredCities>(STORE_FILE, { cities: list })
    if (!(await syncEnabled()) || !gnome.available) return
    const value = serializeWorldClocks(
      list
        .filter((c) => c.code && c.coords)
        .map((c) => ({
          name: c.name,
          code: c.code as string,
          isCity: true,
          coords: c.coords ?? null,
          parentCoords: c.parentCoords ?? null,
        }))
    )
    if (value === gnome.value) return
    const res = await exec('gsettings', ['set', CLOCKS_SCHEMA, CLOCKS_KEY, value])
    if (res.code === 0) gnome = { available: true, value }
    else core.logger.warn('world-clock: writing GNOME Clocks failed', { stderr: res.stderr })
  }

  // ── Formatting preferences ────────────────────────────────────────────────

  let gnomeHour12: boolean | null | undefined

  async function hour12(): Promise<boolean | null> {
    const pref = (await core.settings.read<string>('timeFormat').catch(() => null)) ?? 'auto'
    if (pref === '24h') return false
    if (pref === '12h') return true
    if (gnomeHour12 === undefined) {
      const res = await exec('gsettings', ['get', 'org.gnome.desktop.interface', 'clock-format'])
      gnomeHour12 =
        res.code !== 0
          ? null
          : res.stdout.includes('12h')
            ? true
            : res.stdout.includes('24h')
              ? false
              : null
    }
    return gnomeHour12
  }

  async function listResult(): Promise<ListResult> {
    const cities = saved ?? (await loadSaved())
    const cat = await loadCatalog()
    return {
      cities,
      localTz: systemTimeZone(),
      gweather: cat.gweather,
      gnome: { available: gnome.available, sync: await syncEnabled() },
      hour12: await hour12(),
    }
  }

  async function cardContext(): Promise<CardContext> {
    return {
      t: (key, vars, count) => core.i18n.t(key, vars, count),
      locale: core.i18n.locale,
      hour12: await hour12(),
      localTz: systemTimeZone(),
      now: Date.now(),
    }
  }

  // ── Channels ──────────────────────────────────────────────────────────────

  core.ipc.handle(
    'eval',
    async (payload: unknown): Promise<EvalResult> => {
      const p = (payload ?? {}) as EvalPayload
      if (p.glance) {
        // Glance must answer fast: use the last known list and refresh in the background.
        const cities = saved ?? (await readStored())
        if (!saved)
          void loadSaved().catch((err: unknown) =>
            core.logger.warn('world-clock: load failed', err)
          )
        return { items: glanceItems(cities, await cardContext()) }
      }
      const text = p.text ?? ''
      if (!text.trim()) return { items: [] }
      try {
        const index = await getIndex()
        const ctx = await cardContext()
        const q = parseInlineQuery(text, index, { now: ctx.now, localTz: ctx.localTz })
        if (!q) return { items: [] }
        const cities = q.kind === 'list' ? (saved ?? (await loadSaved())) : []
        return { items: [buildCard(q, cities, ctx)] }
      } catch (err) {
        core.logger.error('world-clock: eval failed', err)
        return { items: [] }
      }
    },
    { expose: 'public' }
  )

  core.ipc.handle('list', async (): Promise<ListResult> => {
    await loadSaved()
    return listResult()
  })

  core.ipc.handle('refresh', async (): Promise<ListResult> => {
    gnomeHour12 = undefined
    await loadCatalog(true)
    await loadSaved()
    return listResult()
  })

  core.ipc.handle('search', async (payload: unknown): Promise<SearchResult> => {
    const query = String((payload as { query?: unknown } | null)?.query ?? '')
    const index = await getIndex()
    return { cities: index.search(query, 20) }
  })

  core.ipc.handle('add', async (payload: unknown): Promise<ListResult> => {
    const id = String((payload as { id?: unknown } | null)?.id ?? '')
    const index = await getIndex()
    const city = index.get(id)
    if (!city) throw new Error(`Unknown city: ${id}`)
    const list = saved ?? (await loadSaved())
    if (!list.some((c) => c.id === city.id)) {
      await persist([...list, { ...city, addedAt: Date.now() }])
    }
    return listResult()
  })

  core.ipc.handle('remove', async (payload: unknown): Promise<ListResult> => {
    const ids = (payload as { ids?: unknown } | null)?.ids
    if (!Array.isArray(ids)) throw new Error('remove: ids must be an array')
    const drop = new Set(ids.map(String))
    const list = saved ?? (await loadSaved())
    await persist(list.filter((c) => !drop.has(c.id)))
    return listResult()
  })

  core.ipc.handle('reorder', async (payload: unknown): Promise<ListResult> => {
    const ids = (payload as { ids?: unknown } | null)?.ids
    if (!Array.isArray(ids)) throw new Error('reorder: ids must be an array')
    const list = saved ?? (await loadSaved())
    const byId = new Map(list.map((c) => [c.id, c]))
    const ordered = ids.map((id) => byId.get(String(id))).filter((c): c is SavedCity => !!c)
    if (ordered.length !== list.length || new Set(ordered).size !== list.length) {
      throw new Error('reorder: ids must be a permutation of the saved cities')
    }
    await persist(ordered)
    return listResult()
  })
}
