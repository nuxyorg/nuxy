/**
 * Frontend pieces shared by the one-shot measuring tools (PC Health, Network Doctor, Speed Test):
 * polling the backend's `status` while a run is in progress, plus small view helpers.
 * No host imports: safe in a frontend bundle and in tests.
 */

export interface StatusPollerOptions<T> {
  /** Reads the backend status (usually `invoke('status')`). */
  fetch: () => Promise<T>
  intervalMs: number
  /** False once the tool is closed. */
  isActive: () => boolean
  /** Polling continues only while this is true. */
  isRunning: () => boolean
  onData: (status: T) => void
  onError: (err: unknown) => void
}

/** Loads the status, dropping stale replies, and polls only while a run is in progress. */
export class StatusPoller<T> {
  private timer: ReturnType<typeof setTimeout> | null = null
  private generation = 0

  constructor(private readonly opts: StatusPollerOptions<T>) {}

  async load(): Promise<void> {
    const generation = ++this.generation
    try {
      const status = await this.opts.fetch()
      if (generation === this.generation) this.opts.onData(status)
    } catch (err) {
      if (generation === this.generation) this.opts.onError(err)
    }
  }

  /** Makes any load in flight stale (after a mutation's own reply, or on close). */
  invalidate(): void {
    this.generation++
  }

  /** Schedules the next load when the tool is open and a run is in progress. */
  schedule(): void {
    this.stop()
    if (!this.opts.isActive() || !this.opts.isRunning()) return
    this.timer = setTimeout(() => {
      this.timer = null
      void this.load()
    }, this.opts.intervalMs)
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }
}

const pad = (n: number) => String(n).padStart(2, '0')

/** History row label: short localized date and 24-hour time ("Nov 3 07:05"). */
export function historyTimeLabel(at: number, locale: string): string {
  const d = new Date(at)
  const date = d.toLocaleDateString(locale, { day: 'numeric', month: 'short' })
  return `${date} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** Packages that provide the programs the checks needed but did not find, once each. */
export function missingPackages(
  results: readonly { reason?: string; details: Record<string, unknown> }[],
  packageOf: Readonly<Record<string, string>>
): string[] {
  const missing = results
    .filter((r) => r.reason === 'missing' && typeof r.details.missing === 'string')
    .map((r) => packageOf[r.details.missing as string] ?? (r.details.missing as string))
  return [...new Set(missing)]
}

/**
 * Whether opening the tool should start a run: when loaded without error and there is no run,
 * or the last one finished more than `rerunAfterMs` ago.
 */
export function shouldAutoRun(
  state: {
    loaded: boolean
    error: string | null
    run: { status: string; finishedAt: number | null } | null
  },
  now: number,
  rerunAfterMs: number
): boolean {
  const run = state.run
  if (!state.loaded || state.error) return false
  if (!run) return true
  if (run.status === 'running' || run.finishedAt === null) return false
  return now - run.finishedAt > rerunAfterMs
}
