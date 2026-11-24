import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createMockCore } from '@nuxyorg/extension-sdk/testing'
import {
  CACHE_FILE,
  CACHE_TTL_MS,
  FALLBACK_URL,
  FETCH_TIMEOUT_MS,
  PRIMARY_URL,
  RatesUnavailableError,
  createRates,
} from '../rates.ts'
import { register } from '../backend.ts'
import type { RateTable } from '../types.ts'

const NOW = Date.UTC(2026, 10, 24, 9, 0, 0)
const HOUR = 3_600_000

const frankfurterBody = {
  amount: 1,
  base: 'EUR',
  date: '2026-11-23',
  rates: { USD: 1.0939, TRY: 55.3405, JPY: 174.01, GBP: 0.83673, CNY: 7.2905, CAD: 1.5711 },
}

const openErBody = {
  result: 'success',
  base_code: 'USD',
  time_last_update_unix: Date.UTC(2026, 10, 24, 0, 2, 31) / 1000,
  rates: { USD: 1, EUR: 0.91416, TRY: 50.59, AED: 3.6725, JPY: 159.07 },
}

const ok = (body: unknown) =>
  Promise.resolve(new Response(JSON.stringify(body), { status: 200 })) as Promise<Response>
const fail = () => Promise.reject(new TypeError('fetch failed'))

/** Routes fetch by URL; `null` means the request fails. */
function routeFetch(routes: { primary?: unknown; fallback?: unknown }) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
    const url = String(input)
    if (url === PRIMARY_URL) return routes.primary ? ok(routes.primary) : fail()
    if (url === FALLBACK_URL) return routes.fallback ? ok(routes.fallback) : fail()
    return fail()
  })
}

const cachedEcb = (fetchedAt: number): RateTable => ({
  source: 'ecb',
  base: 'EUR',
  date: '2026-11-21',
  fetchedAt,
  rates: { EUR: 1, USD: 1.08, TRY: 54.9 },
})

describe('rates', () => {
  let core: any
  let now: number

  beforeEach(() => {
    ;({ core } = createMockCore())
    now = NOW
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  const make = () => createRates(core, { now: () => now })

  it('reads the ECB table from Frankfurter and caches it', async () => {
    const fetchSpy = routeFetch({ primary: frankfurterBody })
    const res = await make().get(['USD', 'TRY'])

    expect(fetchSpy).toHaveBeenCalledOnce()
    expect(String(fetchSpy.mock.calls[0][0])).toBe(PRIMARY_URL)
    expect(fetchSpy.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal)
    expect(res.offline).toBe(false)
    expect(res.table).toMatchObject({
      source: 'ecb',
      base: 'EUR',
      date: '2026-11-23',
      fetchedAt: NOW,
    })
    expect(res.table.rates).toMatchObject({ EUR: 1, USD: 1.0939, TRY: 55.3405 })
    expect(core.storage.write).toHaveBeenCalledWith(
      CACHE_FILE,
      expect.objectContaining({ ecb: res.table })
    )
  })

  it('falls back to ExchangeRate-API when Frankfurter is down', async () => {
    const fetchSpy = routeFetch({ fallback: openErBody })
    const res = await make().get(['USD', 'TRY'])

    expect(fetchSpy.mock.calls.map((c) => String(c[0]))).toEqual([PRIMARY_URL, FALLBACK_URL])
    expect(res.offline).toBe(false)
    expect(res.table).toMatchObject({ source: 'open-er', base: 'USD', date: '2026-11-24' })
    expect(res.table.rates.TRY).toBe(50.59)
  })

  it('falls back to ExchangeRate-API for a currency the ECB does not publish', async () => {
    const fetchSpy = routeFetch({ primary: frankfurterBody, fallback: openErBody })
    const res = await make().get(['AED', 'TRY'])

    expect(fetchSpy).toHaveBeenCalledTimes(2)
    expect(res.table.source).toBe('open-er')
    expect(res.table.rates.AED).toBe(3.6725)
  })

  it('treats an HTTP error or a malformed body as a failed source', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) =>
      String(input) === PRIMARY_URL
        ? Promise.resolve(new Response('oops', { status: 503 }))
        : ok({ result: 'error', 'error-type': 'unknown' })
    )
    await expect(make().get(['USD', 'TRY'])).rejects.toBeInstanceOf(RatesUnavailableError)
  })

  it('uses the last cached rates, marked offline, when both sources are down', async () => {
    routeFetch({})
    const stale = cachedEcb(NOW - 3 * 24 * HOUR)
    core.storage.read.mockResolvedValue({ ecb: stale })

    const res = await make().get(['USD', 'TRY'])
    expect(res).toEqual({ table: stale, offline: true })
  })

  it('throws RatesUnavailableError with no source and no cache', async () => {
    routeFetch({})
    await expect(make().get(['USD', 'TRY'])).rejects.toBeInstanceOf(RatesUnavailableError)
  })

  it('serves a fresh cache without fetching, and fetches again after 6 hours', async () => {
    const fetchSpy = routeFetch({ primary: frankfurterBody })
    core.storage.read.mockResolvedValue({ ecb: cachedEcb(NOW) })
    const rates = make()

    now = NOW + CACHE_TTL_MS - 1
    expect((await rates.get(['USD', 'TRY'])).table.date).toBe('2026-11-21')
    expect(fetchSpy).not.toHaveBeenCalled()

    now = NOW + CACHE_TTL_MS + 1
    expect((await rates.get(['USD', 'TRY'])).table.date).toBe('2026-11-23')
    expect(fetchSpy).toHaveBeenCalledOnce()
  })

  it('reads the storage cache once and keeps it in memory', async () => {
    routeFetch({ primary: frankfurterBody })
    const rates = make()
    await rates.get(['USD', 'TRY'])
    await rates.get(['USD', 'JPY'])
    expect(core.storage.read).toHaveBeenCalledOnce()
  })

  it('shares one request between concurrent queries', async () => {
    const fetchSpy = routeFetch({ primary: frankfurterBody })
    const rates = make()
    await Promise.all([rates.get(['USD', 'TRY']), rates.get(['EUR', 'JPY'])])
    expect(fetchSpy).toHaveBeenCalledOnce()
  })

  it('aborts a source after the 3 s timeout', async () => {
    vi.useFakeTimers()
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      if (String(input) === FALLBACK_URL) return ok(openErBody)
      return new Promise<Response>((_, reject) =>
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
      )
    })
    const pending = make().get(['USD', 'TRY'])
    await vi.advanceTimersByTimeAsync(FETCH_TIMEOUT_MS)
    expect(FETCH_TIMEOUT_MS).toBe(3000)
    expect((await pending).table.source).toBe('open-er')
  })

  it('does not retry a down source on every keystroke', async () => {
    const fetchSpy = routeFetch({})
    core.storage.read.mockResolvedValue({ ecb: cachedEcb(NOW - 24 * HOUR) })
    const rates = make()
    await rates.get(['USD', 'TRY'])
    await rates.get(['USD', 'TRY'])
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })
})

describe('calculator backend without a currency query', () => {
  afterEach(() => vi.restoreAllMocks())

  it('never fetches rates or reads the cache', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const { core, handlers } = createMockCore()
    register(core)
    for (const text of [
      '2 + 2',
      '100 km to mi',
      '-40 c to f',
      'hello world',
      '5m tea',
      '100 usd',
    ]) {
      await handlers.eval({ text })
    }
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(core.storage.read).not.toHaveBeenCalled()
  })
})
