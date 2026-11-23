import type { Phase, RunConfig, SpeedResult } from '../types.ts'
import { jitter, median } from '../../shared/measure.ts'
import { ThroughputMeter, nextRequestBytes, serverFromHeaders, serverTimeMs } from './stats.ts'

/** Cloudflare's public speed test endpoints (`__down?bytes=N`, `__up`). */
export const BASE_URL = 'https://speed.cloudflare.com'

export const DEFAULT_CONFIG: RunConfig = {
  pingCount: 20,
  downloadMs: 8000,
  uploadMs: 6000,
  connections: 6,
  warmupMs: 1500,
  startBytes: 100_000,
  // Cloudflare refuses larger downloads (and, past a per-IP quota, anything over ~10 MB).
  maxDownloadBytes: 25_000_000,
  maxUploadBytes: 20_000_000,
  maxDownloadTotal: 250_000_000,
  maxUploadTotal: 100_000_000,
  targetRequestMs: 1000,
  loadedPingEveryMs: 400,
}

/** Throughput window for `liveMbps`. */
const LIVE_WINDOW_MS = 1000
/** Least time between two progress reports during a transfer. */
const LIVE_EVERY_MS = 100

export interface RunProgress {
  phase: Phase
  /** 0…1 */
  phaseProgress: number
  liveMbps: number | null
  result: SpeedResult
}

export interface RunOptions {
  fetch?: typeof fetch
  config?: Partial<RunConfig>
  signal?: AbortSignal
  onProgress?: (p: RunProgress) => void
}

/** The server answered with an error status (403 / 429 when over its quota). */
export class HttpError extends Error {
  readonly status: number
  constructor(status: number) {
    super(`HTTP ${status}`)
    this.name = 'HttpError'
    this.status = status
  }
}

export function emptyResult(): SpeedResult {
  return {
    pingMs: null,
    pingMinMs: null,
    pingMaxMs: null,
    jitterMs: null,
    downloadMbps: null,
    downloadPeakMbps: null,
    uploadMbps: null,
    uploadPeakMbps: null,
    loadedDownMs: null,
    loadedDownJitterMs: null,
    loadedUpMs: null,
    loadedUpJitterMs: null,
    server: null,
    ip: null,
    isp: null,
    bytesDown: 0,
    bytesUp: 0,
  }
}

/** Fields of Cloudflare's `/meta` answer that the result uses. */
interface Meta {
  clientIp?: unknown
  asn?: unknown
  asOrganization?: unknown
}

/** `ip` / `isp` from `/meta`; nothing when it cannot be read (it is refused over quota). */
export function parseMeta(meta: Meta): Pick<SpeedResult, 'ip' | 'isp'> {
  const ip = typeof meta.clientIp === 'string' && meta.clientIp ? meta.clientIp : null
  const org =
    typeof meta.asOrganization === 'string' && meta.asOrganization ? meta.asOrganization : null
  const asn = typeof meta.asn === 'number' ? `AS${meta.asn}` : null
  const isp = org && asn ? `${org} (${asn})` : (org ?? asn)
  return { ip, isp }
}

const abortError = () => new DOMException('The speed test was stopped.', 'AbortError')

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(abortError())
    const onAbort = () => {
      clearTimeout(id)
      reject(abortError())
    }
    const id = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

/** An AbortController that also aborts when `parent` does. */
function childController(parent: AbortSignal): { ctl: AbortController; release: () => void } {
  const ctl = new AbortController()
  const onAbort = () => ctl.abort()
  if (parent.aborted) ctl.abort()
  else parent.addEventListener('abort', onAbort, { once: true })
  return { ctl, release: () => parent.removeEventListener('abort', onAbort) }
}

/**
 * Runs a speed test against Cloudflare: idle round trips, then a timed download and a
 * timed upload over parallel connections, measuring round trips during both (latency
 * under load). Rejects with an `AbortError` when `signal` aborts.
 */
export async function runSpeedTest(opts: RunOptions = {}): Promise<SpeedResult> {
  const f = opts.fetch ?? fetch
  const cfg: RunConfig = { ...DEFAULT_CONFIG, ...opts.config }
  const signal = opts.signal ?? new AbortController().signal
  const now = () => performance.now()
  const result = emptyResult()
  const report = (phase: Phase, phaseProgress: number, liveMbps: number | null = null) =>
    opts.onProgress?.({
      phase,
      phaseProgress: Math.min(1, Math.max(0, phaseProgress)),
      liveMbps,
      result: { ...result },
    })

  /** One empty request; its round trip minus the time the server spent on it. */
  async function ping(s: AbortSignal): Promise<{ ms: number; headers: Headers }> {
    const t0 = now()
    const res = await f(`${BASE_URL}/__down?bytes=0`, { signal: s, cache: 'no-store' })
    await res.arrayBuffer()
    const ms = now() - t0 - serverTimeMs(res.headers.get('server-timing'))
    return { ms: Math.max(0, ms), headers: res.headers }
  }

  /** Round trips every `loadedPingEveryMs` until `s` aborts. */
  async function pingUnderLoad(s: AbortSignal, into: number[]): Promise<void> {
    while (!s.aborted) {
      try {
        await sleep(cfg.loadedPingEveryMs, s)
        into.push((await ping(s)).ms)
      } catch {
        // Aborted at the end of the phase, or a lost round trip: neither counts.
      }
    }
  }

  async function transferPhase(
    phase: 'download' | 'upload',
    budgetMs: number,
    request: (
      bytes: number,
      s: AbortSignal,
      meter: ThroughputMeter,
      onBytes: () => void
    ) => Promise<void>,
    maxBytes: number,
    maxTotal: number
  ): Promise<{
    mbps: number | null
    peakMbps: number | null
    loadedMs: number | null
    loadedJitterMs: number | null
    bytes: number
  }> {
    const { ctl, release } = childController(signal)
    const meter = new ThroughputMeter()
    const loaded: number[] = []
    const start = now()
    const end = start + budgetMs
    // Throttled: a fast link delivers thousands of chunks a second.
    let lastLive = -Infinity
    const live = () => {
      const t = now()
      if (t - lastLive < LIVE_EVERY_MS) return
      lastLive = t
      report(
        phase,
        (t - start) / budgetMs,
        meter.mbpsBetween(Math.max(start, t - LIVE_WINDOW_MS), t)
      )
    }
    // Stops requests still running at the end of the phase.
    const deadline = setTimeout(() => ctl.abort(), budgetMs)
    let failure: unknown = null
    let refusal: HttpError | null = null
    /** Bytes handed to requests so far; the phase ends at `maxTotal`. */
    let reserved = 0
    const worker = async () => {
      let bytes = cfg.startBytes
      while (now() < end && !ctl.signal.aborted) {
        const size = Math.min(bytes, maxTotal - reserved)
        // Data cap reached: the phase is over once the running requests finish.
        if (size <= 0) return
        reserved += size
        const t0 = now()
        try {
          await request(size, ctl.signal, meter, live)
        } catch (err) {
          if (ctl.signal.aborted) return
          reserved -= size
          if (err instanceof HttpError && (err.status === 403 || err.status === 429)) {
            // Over the server's quota: smaller requests may still pass. Give up on this
            // connection once the smallest size is refused too.
            refusal = err
            if (size <= cfg.startBytes) return
            bytes = Math.max(cfg.startBytes, Math.floor(size / 4))
            maxBytes = Math.min(maxBytes, bytes)
            continue
          }
          failure = err
          ctl.abort()
          return
        }
        bytes = nextRequestBytes(size, now() - t0, cfg.targetRequestMs, maxBytes)
      }
    }
    const pinger = pingUnderLoad(ctl.signal, loaded)
    report(phase, 0)
    try {
      await Promise.all(Array.from({ length: cfg.connections }, worker))
    } finally {
      clearTimeout(deadline)
      ctl.abort()
      release()
      await pinger
    }
    if (signal.aborted) throw abortError()
    if (failure) throw failure
    if (refusal && meter.totalBytes === 0) throw refusal
    return {
      mbps: meter.finalMbps(start, cfg.warmupMs),
      peakMbps: meter.peakMbps(LIVE_WINDOW_MS),
      loadedMs: median(loaded),
      loadedJitterMs: jitter(loaded),
      bytes: meter.totalBytes,
    }
  }

  // ── Connection details (best effort, alongside the latency phase) ──────────
  const meta = (async () => {
    try {
      const res = await f(`${BASE_URL}/meta`, { signal, cache: 'no-store' })
      if (!res.ok) return
      Object.assign(result, parseMeta((await res.json()) as Meta))
    } catch {
      // No details: the test does not need them.
    }
  })()

  // ── Latency ────────────────────────────────────────────────────────────────
  report('latency', 0)
  const samples: number[] = []
  // The first request opens the connection (DNS, TLS): left out.
  for (let i = 0; i <= cfg.pingCount; i++) {
    if (signal.aborted) throw abortError()
    const { ms, headers } = await ping(signal)
    if (i === 0) {
      result.server = serverFromHeaders(headers)
      continue
    }
    samples.push(ms)
    result.pingMs = median(samples)
    result.pingMinMs = Math.min(...samples)
    result.pingMaxMs = Math.max(...samples)
    result.jitterMs = jitter(samples)
    report('latency', i / cfg.pingCount)
  }

  // ── Download ───────────────────────────────────────────────────────────────
  const down = await transferPhase(
    'download',
    cfg.downloadMs,
    async (bytes, s, meter, onBytes) => {
      const res = await f(`${BASE_URL}/__down?bytes=${bytes}`, { signal: s, cache: 'no-store' })
      if (!res.ok || !res.body) throw new HttpError(res.status)
      const reader = res.body.getReader()
      let last = now()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        const t = now()
        meter.add(value.byteLength, last, t)
        last = t
        onBytes()
      }
    },
    cfg.maxDownloadBytes,
    cfg.maxDownloadTotal
  )
  await meta
  result.downloadMbps = down.mbps
  result.downloadPeakMbps = down.peakMbps
  result.loadedDownMs = down.loadedMs
  result.loadedDownJitterMs = down.loadedJitterMs
  result.bytesDown = down.bytes

  // ── Upload ─────────────────────────────────────────────────────────────────
  const payload = new Uint8Array(cfg.maxUploadBytes)
  const up = await transferPhase(
    'upload',
    cfg.uploadMs,
    async (bytes, s, meter, onBytes) => {
      const t0 = now()
      const res = await f(`${BASE_URL}/__up`, {
        method: 'POST',
        body: payload.subarray(0, bytes),
        headers: { 'content-type': 'application/octet-stream' },
        signal: s,
      })
      if (!res.ok) throw new HttpError(res.status)
      await res.arrayBuffer()
      meter.add(bytes, t0, now())
      onBytes()
    },
    cfg.maxUploadBytes,
    cfg.maxUploadTotal
  )
  result.uploadMbps = up.mbps
  result.uploadPeakMbps = up.peakMbps
  result.loadedUpMs = up.loadedMs
  result.loadedUpJitterMs = up.loadedJitterMs
  result.bytesUp = up.bytes
  report('upload', 1)
  return { ...result }
}
