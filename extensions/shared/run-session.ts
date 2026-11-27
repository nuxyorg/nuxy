/**
 * Backend pieces shared by the one-shot measuring tools (PC Health, Network Doctor, Speed Test):
 * one background run at a time that the frontend polls, a capped run history, and the omnibar
 * keyword match. No host imports: the tool passes `core.storage` / `core.logger` in.
 */

export interface RunSnapshotBase {
  status: 'running' | 'done' | 'cancelled' | 'error'
  startedAt: number
  finishedAt: number | null
  error: string | null
}

export interface RunWorkContext<S> {
  signal: AbortSignal
  /** Patches the running snapshot; ignored once the run is cancelled or replaced. */
  update: (patch: Partial<S>) => void
}

export interface RunOutcome<S> {
  /** Merged into the snapshot when it is marked done. */
  patch: Partial<S>
  /** Runs after the snapshot is marked done (e.g. saving history); a failure fails the run. */
  afterDone?: (run: S) => Promise<void>
}

export interface RunSessionOptions<S extends RunSnapshotBase, A> {
  /** Log prefix (the tool's name). */
  tag: string
  logger: { warn(message: string): void }
  now?: () => number
  /** The tool's own fields of a fresh snapshot. */
  fresh: () => Omit<S, keyof RunSnapshotBase>
  work: (ctx: RunWorkContext<S>, arg: A) => Promise<RunOutcome<S>>
  /** Extra fields set when the run is cancelled. */
  onCancel?: (run: S) => Partial<S>
  /** Extra fields set when the run fails. */
  onError?: Partial<S>
}

export interface RunSession<S, A> {
  snapshot(): S | null
  /** Starts a run, or returns the one already running. */
  start(arg: A): S
  /** Cancels the running run; null when nothing runs. */
  cancel(): S | null
}

export function createRunSession<S extends RunSnapshotBase, A = void>(
  opts: RunSessionOptions<S, A>
): RunSession<S, A> {
  const now = opts.now ?? Date.now
  let run: S | null = null
  let abort: AbortController | null = null

  async function execute(ctl: AbortController, arg: A): Promise<void> {
    // A cancelled run keeps its cancelled snapshot, even if the work still resolves.
    const current = () => abort === ctl && run !== null && !ctl.signal.aborted
    try {
      const outcome = await opts.work(
        {
          signal: ctl.signal,
          update: (patch) => {
            if (current()) run = { ...run!, ...patch }
          },
        },
        arg
      )
      if (!current()) return
      run = { ...run!, ...outcome.patch, status: 'done', finishedAt: now() }
      await outcome.afterDone?.(run)
    } catch (err) {
      if (!current()) return // cancel() already set the status
      const message = err instanceof Error ? err.message : String(err)
      opts.logger.warn(`${opts.tag}: run failed: ${message}`)
      run = { ...run!, ...opts.onError, status: 'error', error: message, finishedAt: now() }
    } finally {
      if (abort === ctl) abort = null
    }
  }

  return {
    snapshot: () => run,
    start(arg) {
      if (run?.status === 'running') return run
      const ctl = new AbortController()
      abort = ctl
      run = {
        ...opts.fresh(),
        status: 'running',
        startedAt: now(),
        finishedAt: null,
        error: null,
      } as S
      const started = run
      void execute(ctl, arg)
      return started
    },
    cancel() {
      if (!abort || run?.status !== 'running') return null
      run = { ...run, ...opts.onCancel?.(run), status: 'cancelled', finishedAt: now() }
      abort.abort()
      return run
    },
  }
}

export interface HistoryStoreOptions<E> {
  storage: {
    read(file: string): Promise<unknown>
    write(file: string, value: unknown): Promise<unknown>
  }
  logger: { warn(message: string): void }
  tag: string
  /** Most entries kept, newest first. */
  max: number
  isEntry: (x: unknown) => x is E
  file?: string
}

export interface HistoryStore<E> {
  load(): Promise<E[]>
  /** Adds an entry as the newest one. */
  add(entry: E): Promise<void>
  clear(): Promise<void>
}

/** A run history in the extension's storage, read once and kept in memory. */
export function createHistoryStore<E>(opts: HistoryStoreOptions<E>): HistoryStore<E> {
  const file = opts.file ?? 'history.json'
  let history: E[] | null = null

  async function load(): Promise<E[]> {
    if (history) return history
    try {
      const raw = await opts.storage.read(file)
      history = Array.isArray(raw) ? raw.filter(opts.isEntry) : []
    } catch (err) {
      opts.logger.warn(`${opts.tag}: history unreadable: ${String(err)}`)
      history = []
    }
    return history
  }

  async function save(next: E[]): Promise<void> {
    history = next
    await opts.storage.write(file, next)
  }

  return {
    load,
    add: async (entry) => save([entry, ...(await load())].slice(0, opts.max)),
    clear: () => save([]),
  }
}

/** Omnibar match: a whole keyword, or a prefix of 3+ letters of one. */
export function keywordMatcher(keywords: readonly string[]): (text: string) => boolean {
  return (text) => {
    const q = text.trim().toLocaleLowerCase()
    if (!q) return false
    return keywords.some((k) => k === q || (q.length >= 3 && k.startsWith(q)))
  }
}
