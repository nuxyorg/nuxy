import type { CoreContext } from '@nuxyorg/extension-sdk'
import type { ProviderEvalPayload } from '@nuxyorg/core'
import type {
  BrowseSectionId,
  PasteResult,
  ProviderItem,
  SearchResponse,
  SkinTone,
  StoredSymbols,
  SymbolSettings,
} from './types.ts'
import { DEFAULT_BROWSE_SECTION, FILTER_IDS } from './utils/categories.ts'
import { EXT_ID } from './utils/ipc.ts'
import { loadDb, loadUnicode } from './utils/load.ts'
import { pasteCommand, pastePlan } from './utils/paste.ts'
import { parseProviderQuery } from './utils/provider.ts'
import {
  runBrowse,
  runQuery,
  searchLanguages,
  uiLanguage,
  type QueryContext,
} from './utils/respond.ts'
import { createIndex, type SearchIndex } from './utils/search.ts'
import { normalizeSettings, SETTING_KEYS } from './utils/settings.ts'
import { SKIN_TONES } from './utils/skin-tone.ts'

export { EXT_ID }

export const MAX_FAVOURITES = 64
export const PROVIDER_COUNT = 5
const STORE_FILE = 'symbols.json'
/** Longest text `choose` / `copy` accept: one grapheme, or a short identified sequence. */
const MAX_CHAR_LENGTH = 32
/** Lets focus return to the previous window after Nuxy hides. */
const PASTE_DELAY_MS = 150
const PASTE_TIMEOUT_S = '3'

/** A short string without control characters (a newline would press Enter when typed). */
function validChar(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_CHAR_LENGTH &&
    !/\p{Cc}/u.test(value)
  )
}

function isBrowseSection(value: string): value is BrowseSectionId {
  return (
    value === 'favourites' ||
    value === 'recents' ||
    (FILTER_IDS as readonly string[]).includes(value)
  )
}

export interface SymbolsEnv {
  env: Record<string, string | undefined>
  platform: string
  sleep?: (ms: number) => Promise<void>
}

export function createSymbols(core: CoreContext, deps: SymbolsEnv): void {
  core.registry.registerTool({ name: 'symbols' })
  core.registry.registerProvider({ name: 'symbols' })

  const t = (key: string, vars?: Record<string, string | number>) => core.i18n.t(key, vars)
  const sleep = deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)))
  let index: SearchIndex | null = null
  /** The character `paste` may type: the last one chosen with auto-paste on. */
  let pending: string | null = null

  async function readSettings(): Promise<SymbolSettings> {
    const values = await Promise.all(SETTING_KEYS.map((k) => core.settings.read<unknown>(k)))
    return normalizeSettings(Object.fromEntries(SETTING_KEYS.map((k, i) => [k, values[i]])))
  }

  async function readStored(): Promise<StoredSymbols> {
    const raw = await core.storage.read<Partial<StoredSymbols>>(STORE_FILE).catch(() => null)
    const list = (v: unknown) => (Array.isArray(v) ? v.filter(validChar) : [])
    return { recents: list(raw?.recents), favourites: list(raw?.favourites) }
  }

  async function addRecent(char: string): Promise<void> {
    const [stored, settings] = await Promise.all([readStored(), readSettings()])
    stored.recents = [char, ...stored.recents.filter((c) => c !== char)].slice(
      0,
      settings.recentCount
    )
    await core.storage.write(STORE_FILE, stored)
  }

  async function context(limit?: number): Promise<QueryContext> {
    const [settings, stored] = await Promise.all([readSettings(), readStored()])
    const db = loadDb()
    index ??= createIndex(db)
    const uiLang = uiLanguage(core.i18n.locale)
    return {
      db,
      index,
      unicode: loadUnicode,
      uiLang,
      langs: searchLanguages(settings.searchLanguages, uiLang),
      tone: settings.skinTone,
      recents: stored.recents.slice(0, settings.recentCount),
      favourites: stored.favourites,
      limit,
    }
  }

  async function copy(char: string): Promise<void> {
    await core.clipboard.writeText(char)
    await addRecent(char)
  }

  core.ipc.handle('settings', async (): Promise<SymbolSettings> => readSettings())
  core.ipc.handle('state', async (): Promise<StoredSymbols> => readStored())

  core.ipc.handle('query', async (payload: unknown): Promise<SearchResponse> => {
    const body = (payload as { query?: unknown; browse?: unknown } | null) ?? {}
    const query = String(body.query ?? '').slice(0, 1000)
    const browse = typeof body.browse === 'string' ? body.browse : ''
    const ctx = await context()
    // Empty omnibar: browse the sidebar section (default smileys), not just popular.
    if (!query.trim()) {
      const section = isBrowseSection(browse) ? browse : DEFAULT_BROWSE_SECTION
      return runBrowse(section, ctx)
    }
    return runQuery(query, ctx)
  })

  // Enter in the tool: copy, remember, and say whether the frontend should paste.
  core.ipc.handle('choose', async (payload: unknown) => {
    const char = (payload as { char?: unknown } | null)?.char
    if (!validChar(char)) return { copied: false, paste: false }
    await copy(char)
    const paste = (await readSettings()).autoPaste
    pending = paste ? char : null
    return { copied: true, paste }
  })

  core.ipc.handle('pasteSupport', async () => pastePlan(deps.env, deps.platform))

  core.ipc.handle('paste', async (payload: unknown): Promise<PasteResult> => {
    const char = (payload as { char?: unknown } | null)?.char
    if (!pending || char !== pending || !(await readSettings()).autoPaste) {
      return { status: 'failed' }
    }
    pending = null
    const plan = pastePlan(deps.env, deps.platform)
    await sleep(PASTE_DELAY_MS)
    for (const method of plan.methods) {
      const { cmd, args } = pasteCommand(method, char)
      try {
        const res = await core.shell.exec('timeout', ['-k', '1', PASTE_TIMEOUT_S, cmd, ...args])
        if (res.code === 0) return { status: 'ok', method }
        core.logger.info(`symbols: ${cmd} exited ${res.code}`)
      } catch (err) {
        core.logger.warn(`symbols: ${cmd} failed: ${String(err)}`)
      }
    }
    return { status: 'unsupported', blocker: plan.blocker }
  })

  core.ipc.handle('toggleFavourite', async (payload: unknown): Promise<{ favourite: boolean }> => {
    const char = (payload as { char?: unknown } | null)?.char
    if (!validChar(char)) return { favourite: false }
    const stored = await readStored()
    const has = stored.favourites.includes(char)
    stored.favourites = has
      ? stored.favourites.filter((c) => c !== char)
      : [char, ...stored.favourites].slice(0, MAX_FAVOURITES)
    await core.storage.write(STORE_FILE, stored)
    return { favourite: !has }
  })

  core.ipc.handle('setTone', async (payload: unknown): Promise<{ tone: SkinTone }> => {
    const raw = String((payload as { tone?: unknown } | null)?.tone ?? '')
    const tone = (SKIN_TONES as readonly string[]).includes(raw) ? (raw as SkinTone) : 'none'
    await core.settings.write('skinTone', tone)
    return { tone }
  })

  // Enter on the omnibar row: copy without opening the tool, then close the launcher.
  core.ipc.handle(
    'copy',
    async (payload: unknown): Promise<{ hide: boolean }> => {
      const char = (payload as { char?: unknown } | null)?.char
      if (!validChar(char)) return { hide: false }
      await copy(char)
      return { hide: true }
    },
    { expose: 'public' }
  )

  core.ipc.handle(
    'eval',
    async (payload: unknown): Promise<{ items: ProviderItem[] }> => {
      const p = (payload ?? {}) as Partial<ProviderEvalPayload>
      if (p.glance) return { items: [] }
      const parsed = parseProviderQuery(String(p.text ?? ''))
      if (!parsed) return { items: [] }
      const res = runQuery(parsed.query, await context(PROVIDER_COUNT))
      const top = res.items.slice(0, PROVIDER_COUNT)
      if (top.length === 0) return { items: [] }
      return {
        items: [
          {
            id: `${EXT_ID}:symbols`,
            title: top.map((i) => i.char).join('  '),
            subtitle: t('provider.subtitle', { name: top[0].name || top[0].uname }),
            icon: 'smile',
            confidence: parsed.exact ? 0.95 : 0.8,
            execute: { channel: 'copy', payload: { char: top[0].char } },
            openTool: EXT_ID,
            toolQuery: parsed.query,
          },
        ],
      }
    },
    { expose: 'public' }
  )
}

export function register(core: CoreContext): void {
  createSymbols(core, { env: { ...process.env }, platform: process.platform })
}
