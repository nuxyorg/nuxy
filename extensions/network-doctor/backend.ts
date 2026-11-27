// cspell:words bağlantı
import type { CoreContext } from '@nuxyorg/extension-sdk'
import type { ProviderEvalPayload } from '@nuxyorg/core'
import type { HistoryEntry, RunSnapshot, StatusResult } from './types.ts'
import { createShellExec } from '../shared/shell-exec.ts'
import { markCancelled } from '../shared/check-runner.ts'
import { createHistoryStore, createRunSession, keywordMatcher } from '../shared/run-session.ts'
import { runChecks } from './utils/runner.ts'
import { diagnose } from './utils/diagnose.ts'
import { scoreResults } from './utils/score.ts'
import { normalizeSettings } from './utils/settings.ts'
import { EXT_ID } from './utils/ipc.ts'
import { networkSummary } from './utils/summary.ts'
import { DIAG_SUMMARY_CHANNEL, type DiagSummary } from '../shared/diag-summary.ts'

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

export const matchesKeyword = keywordMatcher(KEYWORDS)

function isHistoryEntry(x: unknown): x is HistoryEntry {
  if (!x || typeof x !== 'object') return false
  const e = x as Record<string, unknown>
  return typeof e.at === 'number' && typeof e.rule === 'string' && !!e.score
}

const SETTING_KEYS = ['pingTarget', 'dnsDomains', 'keepHistory', 'maskAddresses'] as const

export function register(core: CoreContext): void {
  core.registry.registerTool({ name: 'network-doctor' })
  core.registry.registerProvider({ name: 'network-doctor' })

  const history = createHistoryStore<HistoryEntry>({
    storage: core.storage,
    logger: core.logger,
    tag: 'network-doctor',
    file: HISTORY_FILE,
    max: HISTORY_MAX,
    isEntry: isHistoryEntry,
  })

  async function readSettings() {
    const values = await Promise.all(SETTING_KEYS.map((k) => core.settings.read<unknown>(k)))
    return normalizeSettings(Object.fromEntries(SETTING_KEYS.map((k, i) => [k, values[i]])))
  }

  const session = createRunSession<RunSnapshot>({
    tag: 'network-doctor',
    logger: core.logger,
    fresh: () => ({ results: [], verdict: null, score: null }),
    work: async ({ signal, update }) => {
      const settings = await readSettings()
      const results = await runChecks({
        exec: createShellExec(core.shell.spawn, signal),
        fetch: (input, init) => fetch(input, init),
        signal,
        settings,
        onUpdate: (partial) => update({ results: partial }),
      })
      const verdict = diagnose(results)
      const score = scoreResults(results)
      return {
        patch: { results, verdict, score },
        afterDone: async (run) => {
          if (!settings.keepHistory) return
          const at = run.finishedAt ?? Date.now()
          await history.add({ at, score, rule: verdict.rule, params: verdict.params })
        },
      }
    },
    onCancel: (run) => ({ results: markCancelled(run.results) }),
  })

  core.ipc.handle(
    'status',
    async (): Promise<StatusResult> => ({
      run: session.snapshot(),
      history: await history.load(),
      maskAddresses: (await readSettings()).maskAddresses,
    })
  )

  core.ipc.handle('run', async (): Promise<RunSnapshot> => session.start())

  core.ipc.handle('cancel', async (): Promise<RunSnapshot | null> => session.cancel())

  core.ipc.handle('clearHistory', async (): Promise<null> => {
    await history.clear()
    return null
  })

  // Opens only the portal the finished run found (the payload is ignored on purpose).
  core.ipc.handle('openPortal', async (): Promise<boolean> => {
    const run = session.snapshot()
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

  // PC Health's hub reads the latest result; it never starts a run.
  core.ipc.handle(
    DIAG_SUMMARY_CHANNEL,
    async (): Promise<DiagSummary> =>
      networkSummary({
        run: session.snapshot(),
        history: await history.load(),
        t: (key, params) => core.i18n.t(key, params),
      }),
    { expose: 'public' }
  )
}
