// cspell:words bağlantı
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

/** Omnibar words that offer "Diagnose the connection" (whole word, or a prefix of 3+ letters). */
const KEYWORDS = [
  'internet',
  'network',
  'wifi',
  'wi-fi',
  'dns',
  'connection',
  'ağ',
  'bağlantı',
  'ネットワーク',
  'インターネット',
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

const SETTING_KEYS = ['pingTarget', 'dnsDomains', 'keepHistory', 'maskAddresses'] as const

export function register(core: CoreContext): void {
  core.registry.registerTool({ name: 'network-doctor' })
  core.registry.registerProvider({ name: 'network-doctor' })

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
      core.logger.warn(`network-doctor: history unreadable: ${String(err)}`)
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
      const settings = await readSettings()
      const results = await runChecks({
        exec: createShellExec(core.shell.spawn, ctl.signal),
        fetch: (input, init) => fetch(input, init),
        signal: ctl.signal,
        settings,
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
      if (ctl.signal.aborted) return // cancel() already set the status
      const message = err instanceof Error ? err.message : String(err)
      core.logger.warn(`network-doctor: run failed: ${message}`)
      run = { ...run, status: 'error', error: message, finishedAt: Date.now() }
    } finally {
      if (abort === ctl) abort = null
    }
  }

  core.ipc.handle(
    'status',
    async (): Promise<StatusResult> => ({
      run,
      history: await loadHistory(),
      maskAddresses: (await readSettings()).maskAddresses,
    })
  )

  core.ipc.handle('run', async (): Promise<RunSnapshot> => {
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
    void execute(ctl)
    return run
  })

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

  // Opens only the portal the finished run found (the payload is ignored on purpose).
  core.ipc.handle('openPortal', async (): Promise<boolean> => {
    const step = run?.status === 'done' ? run.verdict?.nextStep : undefined
    if (step?.kind !== 'openPortal' || !/^https?:\/\//i.test(step.url)) return false
    await core.shell.open(step.url)
    return true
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
            icon: 'globe',
            execute: { channel: 'open', payload: {} },
          },
        ],
      }
    },
    { expose: 'public' }
  )

  core.ipc.handle('open', async () => ({ toolId: EXT_ID, query: '' }), { expose: 'public' })
}
