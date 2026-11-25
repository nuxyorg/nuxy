// cspell:words sağlık sıcaklık
import type { CoreContext } from '@nuxyorg/extension-sdk'
import type { ProviderEvalPayload } from '@nuxyorg/core'
import type { CheckResult, HistoryEntry, RunSnapshot, StatusResult } from './types.ts'
import { createShellExec } from './utils/exec.ts'
import { runChecks } from './utils/runner.ts'
import { diagnose } from './utils/diagnose.ts'
import { scoreResults } from './utils/score.ts'
import { normalizeSettings } from './utils/settings.ts'
import { EXT_ID } from './utils/ipc.ts'

const HISTORY_FILE = 'history.json'
export const HISTORY_MAX = 30

const KEYWORDS = [
  'health',
  'smart',
  'ssd',
  'temps',
  'temperature',
  'fan',
  'raid',
  'firmware',
  'battery',
  'sağlık',
  'sıcaklık',
  'ディスク',
  '健康',
]

export function matchesKeyword(text: string): boolean {
  const q = text.trim().toLocaleLowerCase()
  if (!q) return false
  return KEYWORDS.some((k) => k === q || (q.length >= 3 && k.startsWith(q)))
}

function isHistoryEntry(x: unknown): x is HistoryEntry {
  if (!x || typeof x !== 'object') return false
  const e = x as Record<string, unknown>
  return typeof e.at === 'number' && typeof e.rule === 'string' && !!e.score
}

const SETTING_KEYS = ['keepHistory', 'capacityWarnPct'] as const

export function register(core: CoreContext): void {
  core.registry.registerTool({ name: 'pc-health' })
  core.registry.registerProvider({ name: 'pc-health' })

  let run: RunSnapshot | null = null
  let abort: AbortController | null = null
  let history: HistoryEntry[] | null = null

  async function readSettings() {
    const values = await Promise.all(SETTING_KEYS.map((k) => core.settings.read<unknown>(k)))
    return normalizeSettings(Object.fromEntries(SETTING_KEYS.map((k, i) => [k, values[i]])))
  }

  async function loadHistory(): Promise<HistoryEntry[]> {
    if (history) return history
    try {
      const raw = await core.storage.read<unknown>(HISTORY_FILE)
      history = Array.isArray(raw) ? raw.filter(isHistoryEntry) : []
    } catch (err) {
      core.logger.warn(`pc-health: history unreadable: ${String(err)}`)
      history = []
    }
    return history
  }

  async function saveHistory(next: HistoryEntry[]): Promise<void> {
    history = next
    await core.storage.write(HISTORY_FILE, next)
  }

  async function execute(ctl: AbortController, elevatedSmart: boolean): Promise<void> {
    try {
      const settings = await readSettings()
      const home = typeof core.fs.homedir === 'function' ? core.fs.homedir() : ''
      const results = await runChecks({
        fs: {
          readDir: (path) => core.fs.readDir(path),
          readMany: (paths, opts) => core.fs.readMany(paths, opts),
        },
        exec: createShellExec(core.shell.spawn, ctl.signal),
        signal: ctl.signal,
        settings,
        home: home || '/home',
        elevatedSmart,
        onUpdate: (partial) => {
          if (abort === ctl && run) run = { ...run, results: partial }
        },
      })
      if (abort !== ctl || !run) return
      const verdict = diagnose(results)
      const score = scoreResults(results)
      const at = Date.now()
      run = { ...run, status: 'done', results, verdict, score, finishedAt: at }
      if (settings.keepHistory) {
        const prev = await loadHistory()
        const entry: HistoryEntry = { at, score, rule: verdict.rule, params: verdict.params }
        await saveHistory([entry, ...prev].slice(0, HISTORY_MAX))
      }
    } catch (err) {
      if (abort !== ctl || !run) return
      if (ctl.signal.aborted) return
      const message = err instanceof Error ? err.message : String(err)
      core.logger.warn(`pc-health: run failed: ${message}`)
      run = { ...run, status: 'error', error: message, finishedAt: Date.now() }
    } finally {
      if (abort === ctl) abort = null
    }
  }

  function startRun(elevatedSmart: boolean): RunSnapshot {
    if (run?.status === 'running') return run
    const ctl = new AbortController()
    abort = ctl
    run = {
      status: 'running',
      results: [],
      verdict: null,
      score: null,
      startedAt: Date.now(),
      finishedAt: null,
      error: null,
    }
    void execute(ctl, elevatedSmart)
    return run
  }

  core.ipc.handle(
    'status',
    async (): Promise<StatusResult> => ({
      run,
      history: await loadHistory(),
    })
  )

  core.ipc.handle('run', async (): Promise<RunSnapshot> => startRun(false))

  core.ipc.handle('runElevatedSmart', async (): Promise<RunSnapshot> => startRun(true))

  core.ipc.handle('cancel', async (): Promise<RunSnapshot | null> => {
    if (!abort || run?.status !== 'running') return null
    const results = run.results.map(
      (r): CheckResult =>
        r.status === 'running' ? { ...r, status: 'skipped', reason: 'cancelled' } : r
    )
    run = { ...run, status: 'cancelled', results, finishedAt: Date.now() }
    abort.abort()
    return run
  })

  core.ipc.handle('clearHistory', async (): Promise<null> => {
    await saveHistory([])
    return null
  })

  core.ipc.handle(
    'eval',
    async (payload: ProviderEvalPayload | null) => {
      if (payload?.glance || !matchesKeyword(payload?.text ?? '')) return { items: [] }
      return {
        items: [
          {
            id: EXT_ID,
            title: core.i18n.t('provider.title'),
            subtitle: core.i18n.t('provider.subtitle'),
            icon: 'gauge',
            execute: { channel: 'open', payload: {} },
          },
        ],
      }
    },
    { expose: 'public' }
  )

  core.ipc.handle('open', async () => ({ toolId: EXT_ID, query: '' }), { expose: 'public' })
}
