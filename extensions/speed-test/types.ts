/** Step of a running test, in order. */
export type Phase = 'latency' | 'download' | 'upload'

/** The Cloudflare location that answered (from its `cf-meta-*` / `CF-RAY` headers). */
export interface ServerInfo {
  /** Airport code of the Cloudflare data centre, e.g. `IST`. */
  colo: string | null
  city: string | null
  country: string | null
}

/** A finished (or partly finished) measurement. Unmeasured values are null. */
export interface SpeedResult {
  /** Median round trip with an idle connection, ms. */
  pingMs: number | null
  pingMinMs: number | null
  pingMaxMs: number | null
  /** Mean change between consecutive idle round trips, ms. */
  jitterMs: number | null
  /** Average after the warm-up, Mbps. */
  downloadMbps: number | null
  /** Best one-second window, Mbps. */
  downloadPeakMbps: number | null
  uploadMbps: number | null
  uploadPeakMbps: number | null
  /** Median round trip while downloading / uploading (bufferbloat), ms. */
  loadedDownMs: number | null
  loadedDownJitterMs: number | null
  loadedUpMs: number | null
  loadedUpJitterMs: number | null
  server: ServerInfo | null
  /** The address the server saw, and its network (`Org (AS123)`), when Cloudflare told. */
  ip: string | null
  isp: string | null
  /** Bytes moved by the test, both ways. */
  bytesDown: number
  bytesUp: number
}

export interface HistoryEntry extends SpeedResult {
  /** Epoch ms when the test finished. */
  at: number
}

/** Live view of a test, as polled by the frontend. */
export interface RunSnapshot {
  status: 'running' | 'done' | 'cancelled' | 'error'
  phase: Phase
  /** Share of the current phase done, 0…1. */
  phaseProgress: number
  /** Throughput over the last second of the current transfer phase, Mbps. */
  liveMbps: number | null
  result: SpeedResult
  startedAt: number
  finishedAt: number | null
  error: string | null
}

export interface StatusResult {
  run: RunSnapshot | null
  history: HistoryEntry[]
}

/** Timing knobs of a run; see `DEFAULT_CONFIG` in `utils/runner.ts`. */
export interface RunConfig {
  /** Idle round trips (the first one, which opens the connection, is not counted). */
  pingCount: number
  downloadMs: number
  uploadMs: number
  /** Parallel requests per transfer phase. */
  connections: number
  /** The start of each transfer phase left out of the result (TCP slow start). */
  warmupMs: number
  startBytes: number
  maxDownloadBytes: number
  maxUploadBytes: number
  /** Data cap per phase: no new request starts once this much is requested. */
  maxDownloadTotal: number
  maxUploadTotal: number
  /** Request size grows until one request takes about this long. */
  targetRequestMs: number
  /** Gap between round trips measured during a transfer phase. */
  loadedPingEveryMs: number
}
