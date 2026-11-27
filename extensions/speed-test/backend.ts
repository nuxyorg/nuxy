import type { CoreContext } from '@nuxyorg/extension-sdk'
import type { HistoryEntry, RunSnapshot, StatusResult } from './types.ts'
import { emptyResult, runSpeedTest } from './utils/runner.ts'
import { createHistoryStore, createRunSession } from '../shared/run-session.ts'
import { DIAG_SUMMARY_CHANNEL, type DiagSummary } from '../shared/diag-summary.ts'
import { speedSummary } from './utils/summary.ts'

const HISTORY_FILE = 'history.json'
export const HISTORY_MAX = 20

function isHistoryEntry(x: unknown): x is HistoryEntry {
  if (!x || typeof x !== 'object') return false
  const e = x as Record<string, unknown>
  return typeof e.at === 'number' && typeof e.bytesDown === 'number'
}

export function register(core: CoreContext): void {
  core.registry.registerTool({ name: 'speed-test' })

  const history = createHistoryStore<HistoryEntry>({
    storage: core.storage,
    logger: core.logger,
    tag: 'speed-test',
    file: HISTORY_FILE,
    max: HISTORY_MAX,
    isEntry: isHistoryEntry,
  })

  const session = createRunSession<RunSnapshot>({
    tag: 'speed-test',
    logger: core.logger,
    fresh: () => ({ phase: 'latency', phaseProgress: 0, liveMbps: null, result: emptyResult() }),
    work: async ({ signal, update }) => {
      const result = await runSpeedTest({
        signal,
        onProgress: (p) =>
          update({
            phase: p.phase,
            phaseProgress: p.phaseProgress,
            liveMbps: p.liveMbps,
            result: p.result,
          }),
      })
      return {
        patch: { phaseProgress: 1, liveMbps: null, result },
        afterDone: (run) => history.add({ ...result, at: run.finishedAt ?? Date.now() }),
      }
    },
    onCancel: () => ({ liveMbps: null }),
    onError: { liveMbps: null },
  })

  core.ipc.handle(
    'status',
    async (): Promise<StatusResult> => ({
      run: session.snapshot(),
      history: await history.load(),
    })
  )

  core.ipc.handle('start', async (): Promise<RunSnapshot> => session.start())

  core.ipc.handle('cancel', async (): Promise<RunSnapshot | null> => session.cancel())

  core.ipc.handle('clearHistory', async (): Promise<null> => {
    await history.clear()
    return null
  })

  // PC Health's hub reads the latest result; it never starts a test (they use bandwidth).
  core.ipc.handle(
    DIAG_SUMMARY_CHANNEL,
    async (): Promise<DiagSummary> =>
      speedSummary({
        run: session.snapshot(),
        history: await history.load(),
        t: (key, params) => core.i18n.t(key, params),
        locale: core.i18n.locale || 'en',
      }),
    { expose: 'public' }
  )
}
