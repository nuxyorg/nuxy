// cspell:words meteo
import type { CacheEntry, Forecast, ForecastCache, ForecastResult } from '../types.ts'
import { hasCurrentSchema, roundCoord } from './open-meteo.ts'

/** Forecasts are reused for 15 minutes. */
export const CACHE_TTL_MS = 15 * 60 * 1000
/** Most cached locations kept in `cache.json`. */
export const CACHE_MAX_ENTRIES = 24

/** Same precision as the request, so nearby ids share one entry. */
export function cacheKey(lat: number, lon: number): string {
  return `${roundCoord(lat)},${roundCoord(lon)}`
}

export function isFresh(entry: CacheEntry | null | undefined, now: number): boolean {
  return (
    !!entry &&
    hasCurrentSchema(entry.forecast) &&
    now - entry.fetchedAt < CACHE_TTL_MS &&
    now >= entry.fetchedAt
  )
}

/** Keeps the `max` most recently fetched entries. */
export function pruneCache(cache: ForecastCache, max = CACHE_MAX_ENTRIES): ForecastCache {
  const entries = Object.entries(cache).sort((a, b) => b[1].fetchedAt - a[1].fetchedAt)
  return Object.fromEntries(entries.slice(0, max))
}

/**
 * Fresh cache → returned as is. Otherwise fetches; on failure the old entry is
 * returned as `stale` (with the error), and without one the error is thrown.
 *
 * @returns The result, plus `entry` when a new fetch should be stored.
 */
export async function resolveForecast(
  cached: CacheEntry | null | undefined,
  now: number,
  force: boolean,
  fetcher: () => Promise<Forecast>
): Promise<{ result: ForecastResult; entry?: CacheEntry }> {
  if (cached && !force && isFresh(cached, now)) {
    return { result: { forecast: cached.forecast, fetchedAt: cached.fetchedAt, stale: false } }
  }
  try {
    const forecast = await fetcher()
    const entry: CacheEntry = { fetchedAt: now, forecast }
    return { result: { forecast, fetchedAt: now, stale: false }, entry }
  } catch (err) {
    if (!cached) throw err
    return {
      result: {
        forecast: cached.forecast,
        fetchedAt: cached.fetchedAt,
        stale: true,
        error: err instanceof Error ? err.message : String(err),
      },
    }
  }
}
