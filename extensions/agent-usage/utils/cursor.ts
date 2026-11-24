import type { DayBucket, ModelBucket, TokenTotals, UsageWindow } from '../types.ts'
import { clampPercent, emptyTotals, num } from './format.ts'
import { applyToHistory } from './history.ts'

export const CURSOR_USAGE_URL =
  'https://api2.cursor.sh/aiserver.v1.DashboardService/GetCurrentPeriodUsage'
export const CURSOR_AGG_URL =
  'https://api2.cursor.sh/aiserver.v1.DashboardService/GetAggregatedUsageEvents'
export const CURSOR_EVENTS_URL =
  'https://api2.cursor.sh/aiserver.v1.DashboardService/GetFilteredUsageEvents'

/** Max pages of usage events to pull (100 events each). */
export const CURSOR_EVENTS_MAX_PAGES = 10

const SAFE_PREFIX = 'cursor-safe-storage:v1:'
/** Monthly window length Cursor bills on (30 days). */
const MONTHLY_MINUTES = 43_200

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

function epochMs(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string' && v.trim()) {
    const n = Number(v)
    if (Number.isFinite(n)) return n
  }
  return null
}

function tokenCount(v: unknown): number {
  if (typeof v === 'string' && v.trim()) {
    const n = Number(v)
    return Number.isFinite(n) ? n : 0
  }
  return num(v)
}

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/**
 * Cursor 3.27+ stores `cursorAuth/accessToken` as Electron safeStorage
 * ciphertext (`cursor-safe-storage:v1:` + base64 of a `v10`/`v11` OSCrypt blob).
 * Older builds keep a plain JWT — those are returned unchanged.
 *
 * Uses the Web Crypto API (no Node built-ins) with the same PBKDF2 /
 * AES-128-CBC recipe Chromium OSCrypt uses on Linux.
 */
/** Copy into a fresh ArrayBuffer so Web Crypto's BufferSource typing is happy. */
function asBufferSource(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return copy
}

export async function decryptCursorToken(
  value: string,
  password: Uint8Array
): Promise<string | null> {
  if (!value.startsWith(SAFE_PREFIX)) return value || null
  try {
    const raw = b64ToBytes(value.slice(SAFE_PREFIX.length))
    if (raw.length < 4) return null
    const body = asBufferSource(raw.subarray(3)) // strip v10 / v11
    const baseKey = await crypto.subtle.importKey(
      'raw',
      asBufferSource(password),
      'PBKDF2',
      false,
      ['deriveBits']
    )
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt: new TextEncoder().encode('saltysalt'), iterations: 1, hash: 'SHA-1' },
      baseKey,
      128
    )
    const key = await crypto.subtle.importKey('raw', bits, { name: 'AES-CBC' }, false, ['decrypt'])
    const iv = new Uint8Array(16).fill(0x20)
    const plain = await crypto.subtle.decrypt({ name: 'AES-CBC', iv }, key, body)
    const text = new TextDecoder().decode(plain)
    return text || null
  } catch {
    return null
  }
}

/** Windows from `GetCurrentPeriodUsage` (plan spend % for the billing cycle). */
export function parseCursorLimits(data: unknown): UsageWindow[] {
  if (!isObj(data)) return []
  const plan = isObj(data.planUsage) ? data.planUsage : null
  if (!plan) return []
  const resetsAt = epochMs(data.billingCycleEnd)
  const start = epochMs(data.billingCycleStart)
  const windowMinutes =
    start !== null && resetsAt !== null && resetsAt > start
      ? Math.round((resetsAt - start) / 60_000)
      : MONTHLY_MINUTES

  const out: UsageWindow[] = []
  const rows: [string, string | null, unknown][] = [
    ['monthly', null, plan.totalPercentUsed],
    ['auto', 'Auto', plan.autoPercentUsed],
    ['api', 'API', plan.apiPercentUsed],
  ]
  for (const [id, label, raw] of rows) {
    if (typeof raw !== 'number' || !Number.isFinite(raw)) continue
    out.push({
      id,
      kind: 'monthly',
      label,
      windowMinutes,
      usedPercent: clampPercent(raw),
      resetsAt,
    })
  }
  return out
}

/** Token totals from `GetAggregatedUsageEvents` (pass local-midnight as startDate). */
export function parseCursorAggregates(data: unknown): TokenTotals {
  if (!isObj(data)) return emptyTotals()
  const cents = typeof data.totalCostCents === 'number' ? data.totalCostCents : null
  return {
    input: tokenCount(data.totalInputTokens),
    output: tokenCount(data.totalOutputTokens),
    cacheRead: tokenCount(data.totalCacheReadTokens),
    cacheWrite: tokenCount(data.totalCacheWriteTokens),
    costUsd: cents === null ? null : Math.round(cents) / 100,
  }
}

function eventTotals(tu: Obj): TokenTotals {
  const cents = typeof tu.totalCents === 'number' ? tu.totalCents : null
  return {
    input: tokenCount(tu.inputTokens),
    output: tokenCount(tu.outputTokens),
    cacheRead: tokenCount(tu.cacheReadTokens),
    cacheWrite: tokenCount(tu.cacheWriteTokens),
    costUsd: cents === null ? null : cents / 100,
  }
}

/**
 * Fills `history` from `GetFilteredUsageEvents.usageEventsDisplay` and returns
 * a per-model rollup for the same window (highest spend first).
 */
export function parseCursorEvents(events: unknown, history: DayBucket[]): ModelBucket[] {
  const list = Array.isArray(events) ? events : []
  const byModel = new Map<string, ModelBucket>()
  for (const raw of list) {
    if (!isObj(raw)) continue
    const at = epochMs(raw.timestamp)
    if (at === null) continue
    const tu = isObj(raw.tokenUsage) ? raw.tokenUsage : null
    if (!tu) continue
    const totals = eventTotals(tu)
    applyToHistory(history, at, totals, 1)
    const model = typeof raw.model === 'string' && raw.model ? raw.model : '?'
    let bucket = byModel.get(model)
    if (!bucket) {
      bucket = { model, totals: emptyTotals(), requests: 0 }
      byModel.set(model, bucket)
    }
    applyModel(bucket, totals)
  }
  return [...byModel.values()].sort(
    (a, b) => (b.totals.costUsd ?? 0) - (a.totals.costUsd ?? 0) || b.totals.output - a.totals.output
  )
}

function applyModel(bucket: ModelBucket, delta: TokenTotals): void {
  bucket.totals.input += delta.input
  bucket.totals.output += delta.output
  bucket.totals.cacheRead += delta.cacheRead
  bucket.totals.cacheWrite += delta.cacheWrite
  if (delta.costUsd !== null) {
    bucket.totals.costUsd = (bucket.totals.costUsd ?? 0) + delta.costUsd
  }
  bucket.requests = (bucket.requests ?? 0) + 1
}
