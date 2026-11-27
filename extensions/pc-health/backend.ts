// cspell:words sağlık sıcaklık
import type { CoreContext } from '@nuxyorg/extension-sdk'
import type { ProviderEvalPayload } from '@nuxyorg/core'
import type { HistoryEntry, RelatedResult, RunSnapshot, StatusResult } from './types.ts'
import { createShellExec } from '../shared/shell-exec.ts'
import { markCancelled } from '../shared/check-runner.ts'
import { createHistoryStore, createRunSession, keywordMatcher } from '../shared/run-session.ts'
import { runChecks } from './utils/runner.ts'
import { HUB_TOOL_IDS, diagnose } from './utils/diagnose.ts'
import { HUB_ENTRIES } from './utils/hub-entries.ts'
import { collectSummaries } from '../shared/diag-summary.ts'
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

export const matchesKeyword = keywordMatcher(KEYWORDS)

function isHistoryEntry(x: unknown): x is HistoryEntry {
  if (!x || typeof x !== 'object') return false
  const e = x as Record<string, unknown>
  return typeof e.at === 'number' && typeof e.rule === 'string' && !!e.score
}

const SETTING_KEYS = ['keepHistory', 'capacityWarnPct'] as const

interface EvalItem {
  id: string
  title: string
  subtitle?: string
  icon?: string
  execute: { channel: string; payload: unknown }
  /** 0–1 ranking hint for the omnibar (missing = 0.5). */
  confidence?: number
}

/** How long the installed hub tools are remembered (one host call per omnibar burst). */
const INSTALLED_TTL_MS = 30_000
/** A hub tool's glance that does not answer within this long is skipped. */
const GLANCE_TIMEOUT_MS = 2000

export function register(core: CoreContext): void {
  core.registry.registerTool({ name: 'pc-health' })
  core.registry.registerProvider({ name: 'pc-health' })

  const history = createHistoryStore<HistoryEntry>({
    storage: core.storage,
    logger: core.logger,
    tag: 'pc-health',
    file: HISTORY_FILE,
    max: HISTORY_MAX,
    isEntry: isHistoryEntry,
  })

  async function readSettings() {
    const values = await Promise.all(SETTING_KEYS.map((k) => core.settings.read<unknown>(k)))
    return normalizeSettings(Object.fromEntries(SETTING_KEYS.map((k, i) => [k, values[i]])))
  }

  const session = createRunSession<RunSnapshot, boolean>({
    tag: 'pc-health',
    logger: core.logger,
    fresh: () => ({ results: [], verdict: null, score: null }),
    work: async ({ signal, update }, elevatedSmart) => {
      const settings = await readSettings()
      const home = typeof core.fs.homedir === 'function' ? core.fs.homedir() : ''
      const results = await runChecks({
        fs: {
          readDir: (path) => core.fs.readDir(path),
          readMany: (paths, opts) => core.fs.readMany(paths, opts),
        },
        exec: createShellExec(core.shell.spawn, signal),
        signal,
        settings,
        home: home || '/home',
        elevatedSmart,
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
    })
  )

  core.ipc.handle('run', async (): Promise<RunSnapshot> => session.start(false))

  core.ipc.handle('runElevatedSmart', async (): Promise<RunSnapshot> => session.start(true))

  core.ipc.handle('cancel', async (): Promise<RunSnapshot | null> => session.cancel())

  let installedCache: { at: number; ids: Set<string> } | null = null

  /** Hub tools that are installed and enabled. */
  async function installedHubTools(): Promise<Set<string>> {
    const now = Date.now()
    if (installedCache && now - installedCache.at < INSTALLED_TTL_MS) return installedCache.ids
    let ids = new Set<string>()
    try {
      const tools = (await core.registry.getCallableTools()) as Array<{ id?: unknown }>
      const hub = new Set<string>(HUB_TOOL_IDS)
      ids = new Set(
        (Array.isArray(tools) ? tools : [])
          .map((t) => t?.id)
          .filter((id): id is string => typeof id === 'string' && hub.has(id))
      )
    } catch (err) {
      core.logger.warn(`pc-health: tool list unavailable: ${String(err)}`)
    }
    installedCache = { at: now, ids }
    return ids
  }

  /**
   * The hub tools are hidden from the glance too: pass on their first glance line, opening
   * that tool (Disk Usage's low-space warning).
   */
  async function hubGlance(): Promise<EvalItem[]> {
    const installed = await installedHubTools()
    const sources = HUB_ENTRIES.filter((e) => e.glance && installed.has(e.toolId))
    const lines = await Promise.all(
      sources.map(async (e): Promise<EvalItem | null> => {
        let timer: ReturnType<typeof setTimeout> | undefined
        try {
          const raw = await Promise.race([
            core.extensions.invoke(e.toolId, 'eval', { text: '', glance: true }),
            new Promise<null>((resolve) => {
              timer = setTimeout(() => resolve(null), GLANCE_TIMEOUT_MS)
            }),
          ])
          const res = raw as { success?: boolean; data?: unknown; items?: unknown } | null
          const body = (res && 'success' in res ? res.data : res) as { items?: unknown } | null
          const first = Array.isArray(body?.items) ? (body.items[0] as EvalItem | undefined) : null
          if (!first || typeof first.title !== 'string' || !first.title.trim()) return null
          return { ...first, execute: { channel: 'open', payload: { toolId: e.toolId } } }
        } catch {
          return null
        } finally {
          clearTimeout(timer)
        }
      })
    )
    return lines.filter((x): x is EvalItem => x !== null)
  }

  // The hub: summaries of the installed diagnostic tools. Reads only; never starts their runs.
  core.ipc.handle(
    'related',
    async (): Promise<RelatedResult> => ({
      tools: await collectSummaries(
        (id, channel, payload) => core.extensions.invoke(id, channel, payload),
        HUB_TOOL_IDS
      ),
    })
  )

  core.ipc.handle('clearHistory', async (): Promise<null> => {
    await history.clear()
    return null
  })

  core.ipc.handle(
    'eval',
    async (payload: ProviderEvalPayload | null) => {
      if (payload?.glance) return { items: await hubGlance() }
      const text = payload?.text ?? ''
      const items: EvalItem[] = []
      if (matchesKeyword(text)) {
        items.push({
          id: EXT_ID,
          title: core.i18n.t('provider.title'),
          subtitle: core.i18n.t('provider.subtitle'),
          icon: 'gauge',
          execute: { channel: 'open', payload: {} },
        })
      }
      const matching = HUB_ENTRIES.filter((e) => e.matches(text))
      if (matching.length > 0) {
        const installed = await installedHubTools()
        for (const e of matching.filter((x) => installed.has(x.toolId))) {
          items.push({
            id: `${EXT_ID}:${e.toolId}`,
            title: core.i18n.t(`hubTools.${e.key}.title`),
            subtitle: core.i18n.t(`hubTools.${e.key}.subtitle`),
            icon: e.icon,
            execute: { channel: 'open', payload: { toolId: e.toolId } },
            // Stands in for the hub tool's own search row: rank like a direct match.
            confidence: 0.9,
          })
        }
      }
      return { items }
    },
    { expose: 'public' }
  )

  // Opens PC Health, or one of its hub tools (only those: the payload is checked).
  core.ipc.handle(
    'open',
    async (payload: { toolId?: unknown } | null) => {
      const toolId = payload?.toolId
      const hub = HUB_TOOL_IDS.find((id) => id === toolId)
      return { toolId: hub ?? EXT_ID, query: '' }
    },
    { expose: 'public' }
  )
}
