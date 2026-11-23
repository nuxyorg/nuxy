import type { ServerInfo } from '../types.ts'

export function median(xs: readonly number[]): number | null {
  if (xs.length === 0) return null
  const s = [...xs].sort((a, b) => a - b)
  const mid = s.length >> 1
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

/** Mean absolute change between consecutive samples (as most speed tests report it). */
export function jitter(xs: readonly number[]): number | null {
  if (xs.length < 2) return null
  let sum = 0
  for (let i = 1; i < xs.length; i++) sum += Math.abs(xs[i] - xs[i - 1])
  return sum / (xs.length - 1)
}

/** Bytes moved in `ms` milliseconds, as megabits per second. */
export function mbps(bytes: number, ms: number): number | null {
  if (ms <= 0) return null
  return (bytes * 8) / ms / 1000
}

/**
 * Time the server spent on a request, from its `Server-Timing` header: the longest `dur`
 * (the entries nest), leaving out `cfL4`, which describes the connection, not the request.
 */
export function serverTimeMs(header: string | null): number {
  if (!header) return 0
  let max = 0
  for (const entry of header.split(',')) {
    const [name, ...params] = entry.split(';').map((s) => s.trim())
    if (!name || name === 'cfL4') continue
    for (const p of params) {
      const m = /^dur=([\d.]+)$/.exec(p)
      if (m) max = Math.max(max, Number(m[1]))
    }
  }
  return Number.isFinite(max) ? max : 0
}

/** The Cloudflare location from `cf-meta-*`, else the airport code `CF-RAY` ends with. */
export function serverFromHeaders(headers: Headers): ServerInfo | null {
  const colo = headers.get('cf-meta-colo') || /-([A-Z]{3})$/.exec(headers.get('cf-ray') ?? '')?.[1]
  if (!colo) return null
  return {
    colo,
    city: headers.get('cf-meta-city') || null,
    country: headers.get('cf-meta-country') || null,
  }
}

/**
 * Size of the next request on a connection: doubled while requests finish in under half
 * the target time, so slow links keep short requests and fast links get big ones.
 */
export function nextRequestBytes(
  bytes: number,
  tookMs: number,
  targetMs: number,
  maxBytes: number
): number {
  const next = tookMs < targetMs / 2 ? bytes * 2 : bytes
  return Math.min(next, maxBytes)
}

interface Transfer {
  bytes: number
  start: number
  end: number
}

/**
 * Bytes over time across parallel connections. Each transfer is spread evenly over its
 * interval, so a window counts only the share that fell inside it.
 */
export class ThroughputMeter {
  private transfers: Transfer[] = []
  totalBytes = 0

  add(bytes: number, start: number, end: number): void {
    this.transfers.push({ bytes, start, end: Math.max(end, start) })
    this.totalBytes += bytes
  }

  bytesBetween(from: number, to: number): number {
    let sum = 0
    for (const t of this.transfers) {
      if (t.end <= from || t.start >= to) {
        // A zero-length transfer exactly at a window edge still counts once.
        if (t.end === t.start && t.start >= from && t.start < to) sum += t.bytes
        continue
      }
      const span = t.end - t.start
      const overlap = Math.min(t.end, to) - Math.max(t.start, from)
      sum += span > 0 ? (t.bytes * overlap) / span : t.bytes
    }
    return sum
  }

  mbpsBetween(from: number, to: number): number | null {
    return mbps(this.bytesBetween(from, to), to - from)
  }

  /** Best `windowMs` window (slid in tenths of it); the whole span when it is shorter. */
  peakMbps(windowMs: number): number | null {
    if (this.transfers.length === 0) return null
    const first = Math.min(...this.transfers.map((t) => t.start))
    const last = Math.max(...this.transfers.map((t) => t.end))
    if (last - first <= windowMs) return this.mbpsBetween(first, last)
    const step = windowMs / 10
    let best = 0
    for (let from = first; from + windowMs <= last; from += step) {
      best = Math.max(best, this.mbpsBetween(from, from + windowMs) ?? 0)
    }
    return best
  }

  /**
   * Throughput after the warm-up, up to the end of the last transfer. A phase that ended
   * early (data cap) leaves out at most its first 30 %.
   */
  finalMbps(phaseStart: number, warmupMs: number): number | null {
    if (this.transfers.length === 0) return null
    const last = Math.max(...this.transfers.map((t) => t.end))
    const from = phaseStart + Math.min(warmupMs, 0.3 * (last - phaseStart))
    return this.mbpsBetween(from, last)
  }
}
