/* cspell:ignore prefs unhides */
import type { CoreContext } from '@nuxyorg/extension-sdk'
import type { UsageStats } from './types.ts'
import {
  DEFAULT_HOME_SETTINGS,
  idList,
  sanitizeHomePrefs,
  type HomePrefs,
} from './utils/home-prefs.ts'

const HOME_PREFS_FILE = 'home-prefs.json'

export function register(core: CoreContext): void {
  let recentTools: string[] = []
  let usageStats: UsageStats = {}
  let homePrefs: HomePrefs = { pinned: [], hidden: [] }

  async function init() {
    try {
      const stored = await core.storage.read<string[]>('tool-history.json')
      if (Array.isArray(stored)) recentTools = stored
    } catch {
      recentTools = []
    }
    try {
      const stats = await core.storage.read<UsageStats>('usage-stats.json')
      if (stats && typeof stats === 'object' && !Array.isArray(stats)) usageStats = stats
    } catch {
      usageStats = {}
    }
    try {
      homePrefs = sanitizeHomePrefs(await core.storage.read<HomePrefs>(HOME_PREFS_FILE))
    } catch {
      homePrefs = { pinned: [], hidden: [] }
    }
  }

  const ready = init()

  async function readBoolSetting(key: string, fallback: boolean): Promise<boolean> {
    try {
      const v = await core.settings.read<boolean>(key)
      return typeof v === 'boolean' ? v : fallback
    } catch {
      return fallback
    }
  }

  async function readIdListSetting(key: string): Promise<string[]> {
    try {
      return idList(await core.settings.read<unknown>(key))
    } catch {
      return []
    }
  }

  /** Pinned/hidden tools plus the home-related shell settings. */
  core.ipc.handle('getHomePrefs', async () => {
    await ready
    return {
      ...homePrefs,
      showHidden: await readBoolSetting('showHiddenTools', DEFAULT_HOME_SETTINGS.showHidden),
      homeGlance: await readBoolSetting('homeGlance', DEFAULT_HOME_SETTINGS.homeGlance),
      homeAutoWidth: await readBoolSetting('homeAutoWidth', DEFAULT_HOME_SETTINGS.homeAutoWidth),
      glanceHidden: await readIdListSetting('glanceHidden'),
      glanceOrder: await readIdListSetting('glanceOrder'),
    }
  })

  core.ipc.handle('setHomePrefs', async (payload: unknown) => {
    await ready
    homePrefs = sanitizeHomePrefs(payload)
    try {
      await core.storage.write(HOME_PREFS_FILE, homePrefs)
    } catch (err) {
      core.logger.error('Failed to persist home prefs', err)
    }
    return homePrefs
  })

  core.ipc.handle('getRecentTools', async () => recentTools)

  core.ipc.handle('getUsageStats', async () => usageStats)

  core.ipc.handle('recordToolUsed', async (payload: unknown) => {
    let toolId: string
    let query: string | undefined

    if (typeof payload === 'string') {
      toolId = payload
    } else if (
      payload &&
      typeof payload === 'object' &&
      !Array.isArray(payload) &&
      'toolId' in payload
    ) {
      const p = payload as { toolId?: unknown; query?: unknown }
      if (typeof p.toolId !== 'string') return recentTools
      toolId = p.toolId
      if (typeof p.query === 'string') query = p.query
    } else {
      return recentTools
    }

    recentTools = [toolId, ...recentTools.filter((id) => id !== toolId)].slice(0, 10)

    if (!usageStats[toolId]) usageStats[toolId] = { count: 0, queries: [] }
    usageStats[toolId].count++
    if (query?.trim()) {
      const q = query.trim().toLowerCase()
      usageStats[toolId].queries = [q, ...usageStats[toolId].queries.filter((x) => x !== q)].slice(
        0,
        50
      )
    }

    try {
      await core.storage.write('tool-history.json', recentTools)
      await core.storage.write('usage-stats.json', usageStats)
    } catch (err) {
      core.logger.error('Failed to persist tool history', err)
    }
    return recentTools
  })
}
