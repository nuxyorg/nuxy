import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { runSpeedTest, type RunProgress } from '../utils/runner.ts'
import type { RunConfig } from '../types.ts'

/** Small budgets so a run takes ~6 s of fake time. */
const CONFIG: RunConfig = {
  pingCount: 5,
  downloadMs: 3000,
  uploadMs: 3000,
  connections: 4,
  warmupMs: 500,
  startBytes: 50_000,
  maxDownloadBytes: 2_000_000,
  maxUploadBytes: 2_000_000,
  maxDownloadTotal: 1_000_000_000,
  maxUploadTotal: 1_000_000_000,
  targetRequestMs: 500,
  loadedPingEveryMs: 250,
}

interface FakeLink {
  /** Bytes per ms, per connection. */
  downRate: number
  upRate: number
  idleRtt: number
  /** Round trip while a transfer is running. */
  loadedRtt: number
  serverTiming?: string
  failOn?: 'ping' | 'download'
  /** Downloads larger than this are refused with 403 (Cloudflare's per-IP quota). */
  refuseAbove?: number
  /** Body of `/meta`; absent → 403. */
  meta?: Record<string, unknown>
  /** Idle round trips in order (cycled); overrides `idleRtt` for pings. */
  pings?: number[]
}

const abortError = () => new DOMException('The operation was aborted.', 'AbortError')

function wait(ms: number, signal?: AbortSignal | null): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError())
    const id = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => {
      clearTimeout(id)
      reject(abortError())
    })
  })
}

/** A Cloudflare-like speed endpoint over fake timers. */
function fakeFetch(link: FakeLink) {
  let active = 0
  let pingIndex = 0
  const requests: Array<{ url: string; method: string; bytes: number; at: number }> = []
  const headers = (): Record<string, string> => ({
    'cf-meta-colo': 'IST',
    'cf-meta-city': 'Istanbul',
    'cf-meta-country': 'TR',
    ...(link.serverTiming ? { 'server-timing': link.serverTiming } : {}),
  })
  const fn = vi.fn(async (input: string | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input)
    const signal = init?.signal ?? null
    const method = init?.method ?? 'GET'
    if (url.endsWith('/meta')) {
      requests.push({ url, method, bytes: 0, at: performance.now() })
      await wait(link.idleRtt, signal)
      if (!link.meta) return new Response('{}', { status: 403 })
      return new Response(JSON.stringify(link.meta), {
        headers: { 'content-type': 'application/json' },
      })
    }
    if (method === 'POST') {
      const bytes = (init!.body as Uint8Array).byteLength
      requests.push({ url, method, bytes, at: performance.now() })
      active++
      try {
        await wait(link.idleRtt + bytes / link.upRate, signal)
      } finally {
        active--
      }
      return new Response('', { headers: headers() })
    }
    const bytes = Number(new URL(url).searchParams.get('bytes'))
    requests.push({ url, method, bytes, at: performance.now() })
    if (bytes === 0) {
      if (link.failOn === 'ping') throw new TypeError('fetch failed')
      const idle = link.pings ? link.pings[pingIndex++ % link.pings.length] : link.idleRtt
      await wait(active > 0 ? link.loadedRtt : idle, signal)
      return new Response(new Uint8Array(0), { headers: headers() })
    }
    if (link.failOn === 'download') throw new TypeError('fetch failed')
    if (link.refuseAbove !== undefined && bytes > link.refuseAbove) {
      await wait(link.idleRtt, signal)
      return new Response('0', { status: 403, headers: headers() })
    }
    await wait(link.idleRtt, signal)
    let left = bytes
    active++
    let open = true
    const done = () => {
      if (open) active--
      open = false
    }
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        if (left <= 0) {
          done()
          controller.close()
          return
        }
        const n = Math.min(left, 64 * 1024)
        try {
          await wait(n / link.downRate, signal)
        } catch (err) {
          done()
          controller.error(err)
          return
        }
        left -= n
        controller.enqueue(new Uint8Array(n))
      },
      cancel: done,
    })
    return new Response(body, { headers: headers() })
  })
  return { fn, requests }
}

const LINK: FakeLink = { downRate: 2_500, upRate: 625, idleRtt: 20, loadedRtt: 80 }

async function run(link: FakeLink, signal?: AbortSignal) {
  const fake = fakeFetch(link)
  const progress: RunProgress[] = []
  const p = runSpeedTest({
    fetch: fake.fn as unknown as typeof fetch,
    config: CONFIG,
    signal,
    onProgress: (x) => progress.push(x),
  })
  return { fake, progress, p }
}

describe('runSpeedTest', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('measures ping, jitter, both directions and the latency under load', async () => {
    const { p } = await run(LINK)
    await vi.advanceTimersByTimeAsync(10_000)
    const r = await p
    expect(r.pingMs).toBeCloseTo(20, 0)
    expect(r.jitterMs).toBeCloseTo(0, 0)
    // 4 connections × 2 500 B/ms = 80 Mbps down; 4 × 625 B/ms = 20 Mbps up.
    expect(r.downloadMbps).toBeGreaterThan(72)
    expect(r.downloadMbps).toBeLessThan(84)
    expect(r.uploadMbps).toBeGreaterThan(16)
    expect(r.uploadMbps).toBeLessThan(21)
    expect(r.loadedDownMs).toBeCloseTo(80, 0)
    expect(r.loadedUpMs).toBeCloseTo(80, 0)
    expect(r.server).toEqual({ colo: 'IST', city: 'Istanbul', country: 'TR' })
    expect(r.bytesDown).toBeGreaterThan(0)
    expect(r.bytesUp).toBeGreaterThan(0)
  })

  it('reports the phases in order with live throughput', async () => {
    const { p, progress } = await run(LINK)
    await vi.advanceTimersByTimeAsync(10_000)
    await p
    const phases = progress.map((x) => x.phase).filter((x, i, a) => a[i - 1] !== x)
    expect(phases).toEqual(['latency', 'download', 'upload'])
    const lateDown = progress.filter((x) => x.phase === 'download').at(-1)!
    expect(lateDown.liveMbps).toBeGreaterThan(60)
    expect(lateDown.phaseProgress).toBeGreaterThan(0.9)
    expect(lateDown.phaseProgress).toBeLessThanOrEqual(1)
    // The download result is known while the upload runs.
    expect(progress.find((x) => x.phase === 'upload')!.result.downloadMbps).not.toBeNull()
  })

  it('subtracts the time the server spent from each round trip', async () => {
    const { p } = await run({ ...LINK, serverTiming: 'cfSpeedEdge;dur=1, cfSpeedWorker;dur=5' })
    await vi.advanceTimersByTimeAsync(10_000)
    expect((await p).pingMs).toBeCloseTo(15, 0)
  })

  it('grows the request size and stays within the phase budgets', async () => {
    const { p, fake } = await run(LINK)
    await vi.advanceTimersByTimeAsync(10_000)
    await p
    const down = fake.requests.filter((x) => x.method === 'GET' && x.bytes > 0)
    expect(down[0].bytes).toBe(CONFIG.startBytes)
    expect(Math.max(...down.map((x) => x.bytes))).toBeGreaterThan(CONFIG.startBytes)
    expect(Math.max(...fake.requests.map((x) => x.bytes))).toBeLessThanOrEqual(2_000_000)
    const firstDown = down[0].at
    expect(down.every((x) => x.at < firstDown + CONFIG.downloadMs)).toBe(true)
    const up = fake.requests.filter((x) => x.method === 'POST')
    expect(up.every((x) => x.at < up[0].at + CONFIG.uploadMs)).toBe(true)
  })

  it('stops when aborted and rejects with an AbortError', async () => {
    const ctl = new AbortController()
    const { p, fake } = await run(LINK, ctl.signal)
    const settled = p.then(
      () => null,
      (e: Error) => e
    )
    await vi.advanceTimersByTimeAsync(1000)
    ctl.abort()
    await vi.advanceTimersByTimeAsync(0)
    const err = await settled
    expect(err?.name).toBe('AbortError')
    const count = fake.requests.length
    await vi.advanceTimersByTimeAsync(10_000)
    expect(fake.requests.length).toBe(count)
  })

  it('rejects when the server cannot be reached', async () => {
    const { p } = await run({ ...LINK, failOn: 'ping' })
    const settled = p.then(
      () => null,
      (e: Error) => e
    )
    await vi.advanceTimersByTimeAsync(100)
    expect((await settled)?.message).toBe('fetch failed')
  })

  it('rejects when the download fails', async () => {
    const { p } = await run({ ...LINK, failOn: 'download' })
    const settled = p.then(
      () => null,
      (e: Error) => e
    )
    await vi.advanceTimersByTimeAsync(10_000)
    expect((await settled)?.message).toBe('fetch failed')
  })

  it('shrinks refused requests and keeps measuring with the sizes the server accepts', async () => {
    const { p, fake } = await run({ ...LINK, refuseAbove: 400_000 })
    await vi.advanceTimersByTimeAsync(10_000)
    const r = await p
    expect(r.downloadMbps).toBeGreaterThan(60)
    const refused = fake.requests.filter((x) => x.method === 'GET' && x.bytes > 400_000)
    expect(refused.length).toBeGreaterThan(0)
    // Each connection backs off after a refusal instead of retrying the same size forever.
    expect(refused.length).toBeLessThan(4 * 4)
  })

  it('fails with the HTTP status when every download is refused', async () => {
    const { p } = await run({ ...LINK, refuseAbove: 0 })
    const settled = p.then(
      () => null,
      (e: Error) => e
    )
    await vi.advanceTimersByTimeAsync(10_000)
    expect((await settled)?.message).toBe('HTTP 403')
  })

  it('ends a phase early once its data cap is reached', async () => {
    const fake = fakeFetch(LINK)
    const p = runSpeedTest({
      fetch: fake.fn as unknown as typeof fetch,
      config: { ...CONFIG, maxDownloadTotal: 3_000_000, maxUploadTotal: 1_000_000 },
    })
    await vi.advanceTimersByTimeAsync(10_000)
    const r = await p
    const sum = (m: string) =>
      fake.requests.filter((x) => x.method === m).reduce((a, x) => a + x.bytes, 0)
    expect(sum('GET')).toBeLessThanOrEqual(3_000_000)
    expect(sum('POST')).toBeLessThanOrEqual(1_000_000)
    expect(r.bytesDown).toBe(3_000_000)
    expect(r.downloadMbps).toBeGreaterThan(40)
  })

  it('reports idle latency spread, loaded jitter and peak speeds', async () => {
    const { p } = await run({ ...LINK, pings: [20, 10, 30, 20, 20, 40] })
    await vi.advanceTimersByTimeAsync(10_000)
    const r = await p
    // The first round trip (connection setup) is left out: samples 10, 30, 20, 20, 40.
    expect(r.pingMinMs).toBeCloseTo(10, 0)
    expect(r.pingMaxMs).toBeCloseTo(40, 0)
    expect(r.pingMs).toBeCloseTo(20, 0)
    expect(r.loadedDownJitterMs).toBeCloseTo(0, 0)
    expect(r.loadedUpJitterMs).toBeCloseTo(0, 0)
    expect(r.downloadPeakMbps).toBeGreaterThanOrEqual(r.downloadMbps! - 0.01)
    expect(r.downloadPeakMbps).toBeLessThan(90)
    expect(r.uploadPeakMbps).toBeGreaterThanOrEqual(r.uploadMbps! - 0.01)
  })

  it('reads the connection details from /meta', async () => {
    const { p } = await run({
      ...LINK,
      meta: {
        clientIp: '203.0.113.7',
        asn: 64500,
        asOrganization: 'Example Net',
        colo: 'FRA',
        city: 'Frankfurt',
        country: 'DE',
      },
    })
    await vi.advanceTimersByTimeAsync(10_000)
    const r = await p
    expect(r.ip).toBe('203.0.113.7')
    expect(r.isp).toBe('Example Net (AS64500)')
    // Where the client is (meta) does not replace where the server is (headers).
    expect(r.server).toEqual({ colo: 'IST', city: 'Istanbul', country: 'TR' })
  })

  it('goes on without connection details when /meta is refused', async () => {
    const { p } = await run(LINK)
    await vi.advanceTimersByTimeAsync(10_000)
    const r = await p
    expect(r.ip).toBeNull()
    expect(r.isp).toBeNull()
    expect(r.downloadMbps).not.toBeNull()
  })
})
