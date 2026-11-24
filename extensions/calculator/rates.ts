/**
 * Exchange rates for currency.ts. Fetched only when a currency query is typed
 * (never in the background), from two keyless sources:
 * - Frankfurter: ECB reference rates, ~30 major currencies, once per ECB working day;
 * - ExchangeRate-API open access: 160+ currencies, daily; used when Frankfurter
 *   is down or lacks a currency. Its terms require attribution (see backend.ts).
 * Tables are cached in `storage` for 6 hours; when both sources are down the
 * last cached table is served, marked offline.
 */
import type { CoreContext } from '@nuxyorg/extension-sdk'
import type { RateSource, RateTable } from './types.ts'

export const PRIMARY_URL = 'https://api.frankfurter.dev/v1/latest?from=EUR'
export const FALLBACK_URL = 'https://open.er-api.com/v6/latest/USD'
export const CACHE_FILE = 'rates.json'
export const CACHE_TTL_MS = 6 * 60 * 60 * 1000
export const FETCH_TIMEOUT_MS = 3000
/** A source that just failed is not asked again for this long, so offline typing stays instant. */
export const RETRY_AFTER_MS = 60_000

export type RateCache = Partial<Record<RateSource, RateTable>>

export interface Rates {
  table: RateTable
  /** True when no source answered and a stale cached table is served. */
  offline: boolean
}

export class RatesUnavailableError extends Error {
  constructor() {
    super('Exchange rates unavailable: no source answered and nothing is cached')
    this.name = 'RatesUnavailableError'
  }
}

type Parsed = Omit<RateTable, 'fetchedAt'>

function validRates(rates: unknown): rates is Record<string, number> {
  if (!rates || typeof rates !== 'object') return false
  const entries = Object.entries(rates)
  return (
    entries.length > 0 &&
    entries.every(([code, v]) => /^[A-Z]{3}$/.test(code) && Number.isFinite(v) && (v as number) > 0)
  )
}

/** `{ base: 'EUR', date: '2026-11-23', rates: { USD: 1.09, … } }` (the base is not listed). */
function parseFrankfurter(body: unknown): Parsed | null {
  const b = body as { base?: unknown; date?: unknown; rates?: unknown } | null
  if (typeof b?.base !== 'string' || typeof b.date !== 'string' || !validRates(b.rates)) return null
  return { source: 'ecb', base: b.base, date: b.date, rates: { ...b.rates, [b.base]: 1 } }
}

/** `{ result: 'success', base_code: 'USD', time_last_update_unix, rates }`. */
function parseOpenEr(body: unknown): Parsed | null {
  const b = body as {
    result?: unknown
    base_code?: unknown
    time_last_update_unix?: unknown
    rates?: unknown
  } | null
  if (
    b?.result !== 'success' ||
    typeof b.base_code !== 'string' ||
    typeof b.time_last_update_unix !== 'number' ||
    !validRates(b.rates)
  )
    return null
  const date = new Date(b.time_last_update_unix * 1000).toISOString().slice(0, 10)
  return { source: 'open-er', base: b.base_code, date, rates: { ...b.rates, [b.base_code]: 1 } }
}

const SOURCES: { source: RateSource; url: string; parse: (body: unknown) => Parsed | null }[] = [
  { source: 'ecb', url: PRIMARY_URL, parse: parseFrankfurter },
  { source: 'open-er', url: FALLBACK_URL, parse: parseOpenEr },
]

function isRateTable(t: unknown): t is RateTable {
  const r = t as RateTable | null
  return (
    typeof r?.base === 'string' &&
    typeof r.date === 'string' &&
    typeof r.fetchedAt === 'number' &&
    validRates(r.rates)
  )
}

function covers(table: RateTable | null | undefined, codes: string[]): table is RateTable {
  return !!table && codes.every((c) => c === table.base || Number.isFinite(table.rates[c]))
}

export function createRates(
  core: CoreContext,
  { now = Date.now }: { now?: () => number } = {}
): { get: (codes: string[]) => Promise<Rates> } {
  let cache: Promise<RateCache> | undefined
  const inflight = new Map<RateSource, Promise<RateTable | null>>()
  const failedAt = new Map<RateSource, number>()

  const loadCache = (): Promise<RateCache> =>
    (cache ??= core.storage.read<RateCache>(CACHE_FILE).then(
      (stored) => {
        const valid: RateCache = {}
        for (const { source } of SOURCES) {
          if (isRateTable(stored?.[source])) valid[source] = { ...stored[source], source }
        }
        return valid
      },
      (err) => {
        core.logger.warn('calculator: could not read the rate cache', String(err))
        return {}
      }
    ))

  const fresh = (t: RateTable) => now() - t.fetchedAt < CACHE_TTL_MS

  async function download(def: (typeof SOURCES)[number]): Promise<RateTable | null> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
    try {
      const res = await fetch(def.url, { signal: controller.signal })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const parsed = def.parse(await res.json())
      if (!parsed) throw new Error('unexpected response')
      const table: RateTable = { ...parsed, fetchedAt: now() }
      failedAt.delete(def.source)
      const stored = await loadCache()
      stored[def.source] = table
      await core.storage
        .write(CACHE_FILE, stored)
        .catch((err) => core.logger.warn('calculator: could not write the rate cache', String(err)))
      return table
    } catch (err) {
      failedAt.set(def.source, now())
      core.logger.warn(`calculator: ${def.source} rates unavailable`, String(err))
      return null
    } finally {
      clearTimeout(timer)
    }
  }

  function fetchSource(def: (typeof SOURCES)[number]): Promise<RateTable | null> {
    const failed = failedAt.get(def.source)
    if (failed !== undefined && now() - failed < RETRY_AFTER_MS) return Promise.resolve(null)
    let pending = inflight.get(def.source)
    if (!pending) {
      pending = download(def).finally(() => inflight.delete(def.source))
      inflight.set(def.source, pending)
    }
    return pending
  }

  return {
    /** A table with every code in `codes`; throws `RatesUnavailableError` when none is found. */
    async get(codes) {
      const stored = await loadCache()
      for (const { source } of SOURCES) {
        const t = stored[source]
        if (covers(t, codes) && fresh(t)) return { table: t, offline: false }
      }
      for (const def of SOURCES) {
        const t = stored[def.source]
        if (t && fresh(t)) continue // fresh but lacks a code: refetching would not add it
        const table = await fetchSource(def)
        if (covers(table, codes)) return { table, offline: false }
      }
      for (const { source } of SOURCES) {
        const t = stored[source]
        if (covers(t, codes)) return { table: t, offline: true }
      }
      throw new RatesUnavailableError()
    },
  }
}
