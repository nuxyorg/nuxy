/**
 * aria2c: a multi-connection downloader. One file is split into ranges fetched over
 * several connections at once (`--split`), which is much faster than one curl stream
 * on servers that throttle per connection.
 *
 * aria2 writes the ranges in place, so the file size on disk says nothing about the
 * progress: it is read from the readout lines `--summary-interval=1` prints instead.
 */

export const MAX_CONNECTIONS = 16
const DEFAULT_CONNECTIONS = 8

/** 1–16 connections (aria2's per-server limit); 8 for anything unreadable. */
export function clampConnections(value: unknown): number {
  const n = typeof value === 'string' ? Number(value) : value
  if (typeof n !== 'number' || !Number.isFinite(n)) return DEFAULT_CONNECTIONS
  return Math.min(MAX_CONNECTIONS, Math.max(1, Math.round(n)))
}

export interface Aria2Options {
  url: string
  dir: string
  fileName: string
  connections: number
  /** Continue the partial file (and its `.aria2` control file). */
  resume: boolean
}

export function aria2Args(opts: Aria2Options): string[] {
  const n = clampConnections(opts.connections)
  return [
    `--max-connection-per-server=${n}`,
    `--split=${n}`,
    '--min-split-size=1M',
    `--dir=${opts.dir}`,
    `--out=${opts.fileName}`,
    '--auto-file-renaming=false',
    '--allow-overwrite=false',
    '--file-allocation=none',
    '--summary-interval=1',
    '--console-log-level=error',
    '--enable-color=false',
    '--max-tries=5',
    '--retry-wait=2',
    ...(opts.resume ? ['--continue=true'] : []),
    opts.url,
  ]
}

const UNITS: Record<string, number> = {
  B: 1,
  KiB: 1024,
  MiB: 1024 ** 2,
  GiB: 1024 ** 3,
  TiB: 1024 ** 4,
}

/** "1.5MiB" → bytes; null when it is not an aria2 size. */
export function parseAria2Size(text: string): number | null {
  const m = /^([\d.]+)(B|KiB|MiB|GiB|TiB)$/.exec(text.trim())
  if (!m) return null
  const value = Number(m[1])
  return Number.isFinite(value) ? value * (UNITS[m[2]] ?? 1) : null
}

export interface Aria2Progress {
  bytesDownloaded: number
  totalBytes: number | null
  speedBps: number
}

/** `[#634a8a 32KiB/100MiB(0%) CN:8 DL:668KiB ETA:2m33s]` */
const READOUT_RE = /\[#\w+ ([\d.]+\w+)\/([\d.]+\w+)(?:\(\d+%\))?.*?\bDL:([\d.]+\w+)/
/** `  -> [HttpSkipResponseCommand.cc:239] errorCode=3 Resource not found` */
const ERROR_RE = /errorCode=\d+ (.+)$/

export interface Aria2OutputParser {
  /** Feeds a stdout chunk; returns the progress readouts it completed. */
  push(chunk: string): Aria2Progress[]
  /** The last error aria2 printed (shown when it exits non-zero). */
  lastError(): string | null
}

export function createAria2OutputParser(): Aria2OutputParser {
  let buffer = ''
  let error: string | null = null
  return {
    push(chunk) {
      buffer += chunk
      const lines = buffer.split(/\r?\n|\r/)
      buffer = lines.pop() ?? ''
      const out: Aria2Progress[] = []
      for (const line of lines) {
        const readout = READOUT_RE.exec(line)
        if (readout) {
          const done = parseAria2Size(readout[1])
          const total = parseAria2Size(readout[2])
          const speed = parseAria2Size(readout[3])
          if (done !== null) {
            out.push({
              bytesDownloaded: done,
              totalBytes: total ? total : null,
              speedBps: speed ?? 0,
            })
          }
          continue
        }
        const message = ERROR_RE.exec(line)?.[1]?.trim()
        if (message && !message.startsWith('URI=')) error = message
      }
      return out
    },
    lastError: () => error,
  }
}
