import type { CoreContext } from '@nuxyorg/extension-sdk'
import type {
  StoredApps,
  CatalogCache,
  DesktopApp,
  FavoritePayload,
  IconsPayload,
  IconsResult,
  LaunchPayload,
  ListPayload,
  ListResult,
  UninstallPayload,
} from './types.ts'
import { applicationDirs, scanDesktopApps } from './utils/desktop-scan.ts'
import { collectCategories, filterAndSortApps, normalizeSection } from './utils/filter.ts'
import { loadIconDataUrl, resolveIconPath, resolveThemeOrder } from './utils/icon-resolve.ts'
import { launchDesktopApp } from './utils/launch.ts'
import {
  buildFlatpakUninstallScript,
  buildPacmanRemoveScript,
  buildTerminalCommand,
  parsePacmanOwner,
  planUninstall,
  TERMINAL_DETECT_SCRIPT,
} from './utils/uninstall.ts'

const EXT_ID = 'com.nuxy.apps'
const CATALOG_FILE = 'catalog.json'
const STATE_FILE = 'state.json'
const DEFAULT_TTL_MINUTES = 60
const DEFAULT_RECENT_COUNT = 20
/** Cap how many icons one getIcons call resolves (list can be huge). */
const ICONS_BATCH_MAX = 64

function isDesktopApp(v: unknown): v is DesktopApp {
  const a = v as DesktopApp
  return (
    !!a &&
    typeof a.id === 'string' &&
    typeof a.name === 'string' &&
    typeof a.desktopPath === 'string'
  )
}

function normalizeStored(raw: Partial<StoredApps> | null | undefined): StoredApps {
  const favorites = Array.isArray(raw?.favorites)
    ? raw!.favorites.filter((id): id is string => typeof id === 'string' && id.length > 0)
    : []
  const recents = Array.isArray(raw?.recents)
    ? raw!.recents
        .filter(
          (r): r is { id: string; at: number } =>
            !!r && typeof r.id === 'string' && typeof r.at === 'number'
        )
        .slice(0, 100)
    : []
  return { favorites, recents }
}

export function register(core: CoreContext): void {
  core.registry.registerTool({ name: 'apps' })

  const t = (key: string, vars?: Record<string, string | number>, count?: number): string =>
    core.i18n.t(key, vars, count)
  /** In-memory data-URL cache for this worker (icon files rarely change mid-session). */
  const iconCache = new Map<string, string | null>()
  /** Desktop icon theme order (active → Inherits → fallbacks); refreshed with the catalog. */
  let themeOrderCache: string[] | null = null

  async function iconThemes(): Promise<string[]> {
    if (themeOrderCache) return themeOrderCache
    let gsettingsOut: string | null = null
    try {
      const res = await core.shell.exec('gsettings', [
        'get',
        'org.gnome.desktop.interface',
        'icon-theme',
      ])
      if (res.code === 0) gsettingsOut = res.stdout
    } catch {
      // KDE / non-GNOME: fall back to hicolor chain
    }
    themeOrderCache = await resolveThemeOrder(core.fs, core.fs.homedir(), gsettingsOut)
    return themeOrderCache
  }

  async function readSettingNumber(key: string, fallback: number): Promise<number> {
    try {
      const raw = await core.settings.read<string | number>(key)
      if (raw === null || raw === undefined || raw === '') return fallback
      const n = Number(raw)
      return Number.isFinite(n) && n >= 0 ? n : fallback
    } catch {
      return fallback
    }
  }

  async function readStored(): Promise<StoredApps> {
    const raw = await core.storage.read<Partial<StoredApps>>(STATE_FILE).catch(() => null)
    return normalizeStored(raw)
  }

  async function writeStored(stored: StoredApps): Promise<void> {
    await core.storage.write(STATE_FILE, stored)
  }

  async function readCatalog(): Promise<CatalogCache | null> {
    const raw = await core.storage.read<CatalogCache>(CATALOG_FILE).catch(() => null)
    if (!raw || typeof raw.scannedAt !== 'number' || !Array.isArray(raw.apps)) return null
    if (!raw.apps.every(isDesktopApp)) return null
    return raw
  }

  async function scanNow(): Promise<CatalogCache> {
    const home = core.fs.homedir()
    const locale = core.i18n.locale || 'en'
    const apps = await scanDesktopApps(core.fs, {
      dirs: applicationDirs(home),
      home,
      locale,
    })
    const cache: CatalogCache = { scannedAt: Date.now(), apps }
    await core.storage.write(CATALOG_FILE, cache)
    iconCache.clear()
    themeOrderCache = null
    return cache
  }

  async function catalog(force: boolean): Promise<CatalogCache> {
    if (!force) {
      const cached = await readCatalog()
      if (cached) {
        const ttlMs = (await readSettingNumber('cacheTtlMinutes', DEFAULT_TTL_MINUTES)) * 60_000
        if (Date.now() - cached.scannedAt < ttlMs) return cached
      }
    }
    return scanNow()
  }

  async function buildList(payload?: ListPayload | null): Promise<ListResult> {
    const query = String(payload?.query ?? '')
    const section = normalizeSection(payload?.section)
    const cache = await catalog(!!payload?.refresh)
    const stored = await readStored()
    const apps = filterAndSortApps(cache.apps, stored, { query, section })
    return {
      apps,
      categories: collectCategories(cache.apps),
      section,
    }
  }

  async function findApp(id: string): Promise<DesktopApp> {
    if (!id || typeof id !== 'string') throw new Error(t('error.invalidId'))
    const cache = await catalog(false)
    const app = cache.apps.find((a) => a.id === id)
    if (!app) throw new Error(t('error.notFound'))
    return app
  }

  async function addRecent(id: string): Promise<void> {
    const [stored, max] = await Promise.all([
      readStored(),
      readSettingNumber('recentCount', DEFAULT_RECENT_COUNT),
    ])
    stored.recents = [{ id, at: Date.now() }, ...stored.recents.filter((r) => r.id !== id)].slice(
      0,
      max
    )
    await writeStored(stored)
  }

  async function resolveTerminal(): Promise<string> {
    const configured = (await core.settings.read<string>('terminal'))?.trim()
    if (configured && configured !== 'auto') return configured
    const res = await core.shell.exec('sh', ['-c', TERMINAL_DETECT_SCRIPT])
    const found = res.stdout.trim().split('\n')[0]
    if (res.code !== 0 || !found) throw new Error(t('uninstall.noTerminal'))
    return found
  }

  async function runInTerminal(script: string, prompt: string, targets: string[]): Promise<void> {
    const terminal = await resolveTerminal()
    const { cmd, args } = buildTerminalCommand(terminal, [
      'sh',
      '-c',
      script,
      'sh',
      prompt,
      ...targets,
    ])
    const handle = core.shell.spawn(cmd, args)
    handle.onClose((code) => {
      if (code) core.logger.warn(`apps: terminal ${terminal} exited with code ${code}`)
    })
  }

  core.ipc.handle('list', async (payload: unknown): Promise<ListResult> => {
    return buildList((payload as ListPayload | null) ?? {})
  })

  core.ipc.handle('refresh', async (payload: unknown): Promise<ListResult> => {
    const body = (payload as ListPayload | null) ?? {}
    return buildList({ ...body, refresh: true })
  })

  core.ipc.handle('categories', async (): Promise<string[]> => {
    const cache = await catalog(false)
    return collectCategories(cache.apps)
  })

  core.ipc.handle('launch', async (payload: unknown): Promise<void> => {
    const id = (payload as LaunchPayload | null)?.id
    if (!id || typeof id !== 'string') throw new Error(t('error.invalidId'))
    const app = await findApp(id)
    try {
      await launchDesktopApp(core.shell.exec.bind(core.shell), {
        id: app.id,
        desktopPath: app.desktopPath,
      })
    } catch (err) {
      core.logger.warn('apps: launch failed', err)
      throw new Error(t('error.launchFailed'))
    }
    await addRecent(app.id)
  })

  core.ipc.handle('toggleFavorite', async (payload: unknown): Promise<StoredApps> => {
    const id = (payload as FavoritePayload | null)?.id
    if (!id || typeof id !== 'string') throw new Error(t('error.invalidId'))
    const stored = await readStored()
    if (stored.favorites.includes(id)) {
      stored.favorites = stored.favorites.filter((f) => f !== id)
    } else {
      stored.favorites = [id, ...stored.favorites]
    }
    await writeStored(stored)
    return stored
  })

  core.ipc.handle('uninstall', async (payload: unknown): Promise<void> => {
    const id = (payload as UninstallPayload | null)?.id
    if (!id || typeof id !== 'string') throw new Error(t('error.invalidId'))
    const app = await findApp(id)

    let pacmanOwner: string | null = null
    if (app.source !== 'flatpak' && app.source !== 'snap' && !app.flatpakId) {
      try {
        const res = await core.shell.exec('pacman', ['-Qo', '--', app.desktopPath])
        pacmanOwner = parsePacmanOwner(res.stdout, app.desktopPath)
      } catch {
        pacmanOwner = null
      }
    }

    const plan = planUninstall(app, pacmanOwner)
    if ('error' in plan) {
      if (plan.error === 'snap') throw new Error(t('uninstall.snap'))
      if (plan.error === 'noOwner') throw new Error(t('uninstall.noOwner'))
      throw new Error(t('uninstall.cannot'))
    }

    core.logger.info(`apps: uninstall ${plan.kind} ${plan.target}`)
    const script =
      plan.kind === 'flatpak' ? buildFlatpakUninstallScript() : buildPacmanRemoveScript()
    await runInTerminal(script, t('uninstall.pressEnter'), [plan.target])
  })

  core.ipc.handle('getIcons', async (payload: unknown): Promise<IconsResult> => {
    const ids = ((payload as IconsPayload | null)?.ids ?? [])
      .filter((id): id is string => typeof id === 'string' && id.length > 0)
      .slice(0, ICONS_BATCH_MAX)
    if (ids.length === 0) return {}

    const cache = await catalog(false)
    const byId = new Map(cache.apps.map((a) => [a.id, a]))
    const home = core.fs.homedir()
    const out: IconsResult = {}

    for (const id of ids) {
      if (iconCache.has(id)) {
        const hit = iconCache.get(id)
        if (hit) out[id] = hit
        continue
      }
      const app = byId.get(id)
      if (!app?.icon) {
        iconCache.set(id, null)
        continue
      }
      const path = await resolveIconPath(core.fs, app.icon, home, await iconThemes())
      const dataUrl = path ? await loadIconDataUrl(core.fs, path) : null
      iconCache.set(id, dataUrl)
      if (dataUrl) out[id] = dataUrl
    }
    return out
  })
}

export { EXT_ID }
