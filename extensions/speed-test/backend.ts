import type { CoreContext } from '@nuxyorg/extension-sdk'
import type { HistoryEntry, RunSnapshot, StatusResult } from './types.ts'
import { emptyResult, runSpeedTest } from './utils/runner.ts'

const HISTORY_FILE = 'history.json'
export const HISTORY_MAX = 20

function isHistoryEntry(x: unknown): x is HistoryEntry {
  if (!x || typeof x !== 'object') return false
  const e = x as Record<string, unknown>
  return typeof e.at === 'number' && typeof e.bytesDown === 'number'
}

export function register(core: CoreContext): void {
  core.registry.registerTool({ name: 'speed-test' })

  let run: RunSnapshot | null = null
  let abort: AbortController | null = null
  let history: HistoryEntry[] | null = null

  async function loadHistory(): Promise<HistoryEntry[]> {
    if (history) return history
    try {
      const raw = await core.storage.read<unknown>(HISTORY_FILE)
      history = Array.isArray(raw) ? raw.filter(isHistoryEntry) : []
    } catch (err) {
      core.logger.warn(`speed-test: history unreadable: ${String(err)}`)
      history = []
    }
    return history
  }

  async function saveHistory(next: HistoryEntry[]): Promise<void> {
    history = next
    await core.storage.write(HISTORY_FILE, next)
  }

  async function execute(ctl: AbortController): Promise<void> {
    try {
      const result = await runSpeedTest({
        signal: ctl.signal,
        onProgress: (p) => {
          if (abort !== ctl || !run) return
          run = {
            ...run,
            phase: p.phase,
            phaseProgress: p.phaseProgress,
            liveMbps: p.liveMbps,
            result: p.result,
          }
        },
      })
      if (abort !== ctl || !run) return
      const at = Date.now()
      run = { ...run, status: 'done', phaseProgress: 1, liveMbps: null, result, finishedAt: at }
      const prev = await loadHistory()
      await saveHistory([{ ...result, at }, ...prev].slice(0, HISTORY_MAX))
    } catch (err) {
      if (abort !== ctl || !run) return
      if (ctl.signal.aborted) return // cancel() already set the status
      const message = err instanceof Error ? err.message : String(err)
      core.logger.warn(`speed-test: run failed: ${message}`)
      run = { ...run, status: 'error', liveMbps: null, error: message, finishedAt: Date.now() }
    } finally {
      if (abort === ctl) abort = null
    }
  }

  core.ipc.handle(
    'status',
    async (): Promise<StatusResult> => ({ run, history: await loadHistory() })
  )

  core.ipc.handle('start', async (): Promise<RunSnapshot> => {
    if (run?.status === 'running') return run
    const ctl = new AbortController()
    abort = ctl
    run = {
      status: 'running',
      phase: 'latency',
      phaseProgress: 0,
      liveMbps: null,
      result: emptyResult(),
      startedAt: Date.now(),
      finishedAt: null,
      error: null,
    }
    void execute(ctl)
    return run
  })

  core.ipc.handle('cancel', async (): Promise<RunSnapshot | null> => {
    if (!abort || run?.status !== 'running') return null
    run = { ...run, status: 'cancelled', liveMbps: null, finishedAt: Date.now() }
    abort.abort()
    return run
  })

  core.ipc.handle('clearHistory', async (): Promise<null> => {
    await saveHistory([])
    return null
  })
}
