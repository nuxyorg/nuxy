// cspell:words meteo
import { describe, it, expect, vi } from 'vitest'
import { CACHE_TTL_MS, cacheKey, isFresh, pruneCache, resolveForecast } from '../utils/cache.ts'
import { parseForecast } from '../utils/open-meteo.ts'
import fixture from './fixtures/forecast-istanbul.json'
import type { CacheEntry, ForecastCache } from '../types.ts'

const forecast = parseForecast(fixture)
const T0 = 1_000_000_000_000

describe('cache helpers', () => {
  it('keys by coordinates rounded to the request precision', () => {
    expect(cacheKey(41.018611, 28.964722)).toBe('41.02,28.96')
    expect(cacheKey(41.0213, 28.9611)).toBe('41.02,28.96')
  })

  it('is fresh for 15 minutes when the schema is complete', () => {
    const entry: CacheEntry = { fetchedAt: T0, forecast }
    expect(CACHE_TTL_MS).toBe(15 * 60 * 1000)
    expect(isFresh(entry, T0 + CACHE_TTL_MS - 1)).toBe(true)
    expect(isFresh(entry, T0 + CACHE_TTL_MS)).toBe(false)
    expect(isFresh(null, T0)).toBe(false)
  })

  it('treats an older schema (no pressure / precipMm) as stale', () => {
    const legacy = JSON.parse(JSON.stringify(forecast)) as typeof forecast
    delete (legacy.current as { pressure?: number }).pressure
    for (const h of legacy.hourly) delete (h as { precipMm?: number }).precipMm
    const entry: CacheEntry = { fetchedAt: T0, forecast: legacy }
    expect(isFresh(entry, T0 + 1000)).toBe(false)
  })

  it('prunes the oldest entries', () => {
    const cache: ForecastCache = {}
    for (let i = 0; i < 5; i++) cache[`k${i}`] = { fetchedAt: T0 + i, forecast }
    expect(Object.keys(pruneCache(cache, 3)).sort()).toEqual(['k2', 'k3', 'k4'])
  })
})

describe('resolveForecast', () => {
  it('returns a fresh cache entry without fetching', async () => {
    const fetcher = vi.fn()
    const res = await resolveForecast({ fetchedAt: T0, forecast }, T0 + 1000, false, fetcher)
    expect(fetcher).not.toHaveBeenCalled()
    expect(res.result).toEqual({ forecast, fetchedAt: T0, stale: false })
    expect(res.entry).toBeUndefined()
  })

  it('fetches when forced or expired and returns the new entry', async () => {
    const fetcher = vi.fn().mockResolvedValue(forecast)
    const forced = await resolveForecast({ fetchedAt: T0, forecast }, T0 + 1000, true, fetcher)
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(forced.entry).toEqual({ fetchedAt: T0 + 1000, forecast })
    expect(forced.result.stale).toBe(false)

    const expired = await resolveForecast(
      { fetchedAt: T0, forecast },
      T0 + CACHE_TTL_MS,
      false,
      fetcher
    )
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(expired.result.fetchedAt).toBe(T0 + CACHE_TTL_MS)
  })

  it('falls back to stale data when the fetch fails', async () => {
    const fetcher = vi.fn().mockRejectedValue(new Error('offline'))
    const res = await resolveForecast(
      { fetchedAt: T0, forecast },
      T0 + CACHE_TTL_MS * 4,
      false,
      fetcher
    )
    expect(res.result).toEqual({ forecast, fetchedAt: T0, stale: true, error: 'offline' })
    expect(res.entry).toBeUndefined()
  })

  it('throws when the fetch fails and nothing is cached', async () => {
    const fetcher = vi.fn().mockRejectedValue(new Error('offline'))
    await expect(resolveForecast(null, T0, false, fetcher)).rejects.toThrow('offline')
  })
})
