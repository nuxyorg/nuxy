import type { MatchRequest, MatchResult, RunOutcome } from '../types.ts'
import { matchWorkerSource, runMatch } from './match-kernel.ts'
import { checkRedos } from './redos.ts'
import { parsePattern } from './tokenize.ts'

/** The part of the Web Worker API the matcher uses (a Node thread in tests). */
export interface WorkerLike {
  postMessage(message: unknown): void
  terminate(): void
  onmessage: ((event: { data: unknown }) => void) | null
  onerror: ((event: unknown) => void) | null
}

export type WorkerFactory = () => WorkerLike

/** Time slice of the main-thread fallback, checked between matches. */
export const FALLBACK_SLICE_MS = 50

interface Pending {
  id: number
  resolve: (outcome: RunOutcome) => void
  timer: ReturnType<typeof setTimeout>
  req: MatchRequest
}

interface WorkerReply {
  id: number
  result?: MatchResult
  error?: string
}

/**
 * Runs JavaScript matching off the UI thread. A run that exceeds its time limit
 * terminates the worker; the next run starts a fresh one. Without workers it
 * matches on the main thread in a small time slice, and refuses patterns the
 * static ReDoS check flags (a single catastrophic `exec` cannot be interrupted).
 */
export class Matcher {
  private worker: WorkerLike | null = null
  private pending: Pending | null = null
  private nextId = 1
  private broken = false

  constructor(private readonly factory: WorkerFactory | null) {}

  get mode(): 'worker' | 'main-thread' {
    return this.factory && !this.broken ? 'worker' : 'main-thread'
  }

  run(req: MatchRequest, timeoutMs: number): Promise<RunOutcome> {
    this.cancel()
    if (this.mode === 'main-thread') return Promise.resolve(this.runMainThread(req))
    let worker: WorkerLike
    try {
      worker = this.ensureWorker()
    } catch {
      this.broken = true
      return Promise.resolve(this.runMainThread(req))
    }
    return new Promise<RunOutcome>((resolve) => {
      const id = this.nextId++
      const timer = setTimeout(() => {
        if (this.pending?.id !== id) return
        this.pending = null
        this.killWorker()
        resolve({ status: 'timeout' })
      }, timeoutMs)
      this.pending = { id, resolve, timer, req }
      worker.postMessage({ id, req })
    })
  }

  /** Stops the run in flight (its promise resolves as `cancelled`). */
  cancel(): void {
    const p = this.pending
    if (!p) return
    this.pending = null
    clearTimeout(p.timer)
    // The worker may be stuck in a long match: a fresh one is cheaper than waiting.
    this.killWorker()
    p.resolve({ status: 'cancelled' })
  }

  dispose(): void {
    this.cancel()
    this.killWorker()
  }

  private ensureWorker(): WorkerLike {
    if (this.worker) return this.worker
    const w = this.factory!()
    w.onmessage = (e) => this.onMessage(e.data as WorkerReply)
    w.onerror = () => this.onWorkerError()
    this.worker = w
    return w
  }

  private killWorker(): void {
    const w = this.worker
    this.worker = null
    if (!w) return
    w.onmessage = null
    w.onerror = null
    try {
      w.terminate()
    } catch {
      // already gone
    }
  }

  private onMessage(reply: WorkerReply): void {
    const p = this.pending
    if (!p || reply?.id !== p.id) return
    this.pending = null
    clearTimeout(p.timer)
    if (reply.error !== undefined) p.resolve({ status: 'error', message: reply.error })
    else if (reply.result) p.resolve({ status: 'ok', result: reply.result })
    else p.resolve({ status: 'error', message: 'no result' })
  }

  /** The worker failed to load (e.g. blocked by a CSP): use the main thread from now on. */
  private onWorkerError(): void {
    this.broken = true
    this.killWorker()
    const p = this.pending
    if (!p) return
    this.pending = null
    clearTimeout(p.timer)
    p.resolve(this.runMainThread(p.req))
  }

  private runMainThread(req: MatchRequest): RunOutcome {
    try {
      const parsed = parsePattern(req.source, 'js')
      if (checkRedos(parsed.root, req.source, 'js').risky) return { status: 'unsafe' }
      const result = runMatch({ ...req, deadline: performance.now() + FALLBACK_SLICE_MS })
      return { status: 'ok', result }
    } catch (err) {
      return { status: 'error', message: err instanceof Error ? err.message : String(err) }
    }
  }
}

export interface WorkerGlobals {
  Worker?: new (url: string) => WorkerLike
  Blob?: new (parts: string[], options?: { type: string }) => unknown
  createObjectURL?: (blob: never) => string
}

/**
 * The renderer's factory: the worker source in a blob URL, or in a `data:` URL
 * when blob workers are refused. Null when the runtime has no workers.
 */
export function browserWorkerFactory(
  globals: WorkerGlobals = {
    Worker: (globalThis as { Worker?: WorkerGlobals['Worker'] }).Worker,
    Blob: (globalThis as { Blob?: WorkerGlobals['Blob'] }).Blob,
    createObjectURL:
      typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
        ? (b: never) => URL.createObjectURL(b)
        : undefined,
  }
): WorkerFactory | null {
  const { Worker: W, Blob: B, createObjectURL } = globals
  if (!W) return null
  const source = matchWorkerSource()
  let blobUrl: string | null = null
  let useData = !B || !createObjectURL
  return () => {
    if (!useData) {
      try {
        blobUrl ??= createObjectURL!(new B!([source], { type: 'text/javascript' }) as never)
        return new W(blobUrl)
      } catch {
        useData = true
      }
    }
    return new W(`data:text/javascript;charset=utf-8,${encodeURIComponent(source)}`)
  }
}
