// cspell:words Qdtq
import type { CoreContext } from '@nuxyorg/extension-sdk'
import type { ProviderEvalPayload } from '@nuxyorg/core'
import {
  applyInstalledVersions,
  groupPackages,
  isValidPackageName,
  isValidRepoName,
  parseDesktopCategories,
  parseInfoOutput,
  parseInstalledOutput,
  parseOwners,
  parseQueryOutput,
  parseSearchOutput,
  parseSyncInstalledRepos,
  parseUpdates,
  rankPackages,
} from './utils/parse.ts'
import { openInTerminal } from '../shared/terminal.ts'
import {
  UPDATE_KINDS,
  UPDATE_TOOLS_DETECT_SCRIPT,
  buildInstallScript,
  buildPartialUpdateScript,
  buildRemoveScript,
  buildUpdateScript,
} from './utils/terminal.ts'
import { matchUpdateKinds } from './utils/update-match.ts'
import { splitQueryGroups } from './utils/query.ts'
import type {
  InfoPayload,
  InfoResult,
  InstallManyPayload,
  InstallPayload,
  InstalledPackage,
  InstalledResult,
  OpenToolResult,
  PackageGroup,
  PackageHelper,
  PackageTarget,
  ProviderItem,
  RemovePayload,
  SearchPayload,
  SearchResult,
  UpdateKind,
  UpdatePayload,
  UpdateSelectedPayload,
  UpdatesResult,
} from './types.ts'

const EXT_ID = 'com.nuxy.packages'
/** The home glance count is recomputed at most this often (from cached data only). */
export const GLANCE_TTL_MS = 60 * 60 * 1000
/**
 * arch-update / cachy-update keep the result of their last check (the daily
 * `arch-update.timer`) here, in `checkupdates` format. Reading it is free; no sync.
 */
const ARCH_UPDATE_STATE_SCRIPT =
  'cat -- "${XDG_STATE_HOME:-$HOME/.local/state}/arch-update/last_updates_check"'
const UPDATE_ICONS: Record<UpdateKind, string> = {
  system: 'update',
  firmware: 'chip',
  flatpak: 'package',
}

const HELPERS: PackageHelper[] = ['yay', 'paru', 'pacman']
const MAX_RESULTS = 100
const MAX_BUFFER = 32 * 1024 * 1024
/** pacman's local DB; its mtime changes whenever a package is installed or removed. */
const PACMAN_LOCAL_DB = '/var/lib/pacman/local'
const DESKTOP_CATEGORIES_SCRIPT =
  'grep -H "^Categories=" /usr/share/applications/*.desktop 2>/dev/null'

type ExecResult = { stdout: string; stderr?: string; code: number }

function isEnoent(err: unknown): boolean {
  return (err as NodeJS.ErrnoException | null)?.code === 'ENOENT'
}

export function register(core: CoreContext): void {
  core.registry.registerTool({ name: 'packages' })
  // Omnibar "Update system / firmware / Flatpak" actions and the home glance.
  core.registry.registerProvider({ name: 'packages' })

  let detectedHelper: PackageHelper | null = null
  const t = (key: string, vars?: Record<string, string | number>, count?: number): string =>
    core.i18n.t(key, vars, count)

  /** Last known number of pending updates (tool check or arch-update state file). */
  let glanceCache: { count: number | null; at: number } | null = null
  let updateTools: Promise<Set<string>> | null = null

  async function configuredHelper(): Promise<PackageHelper | null> {
    const preferred = await core.settings.read<string>('helper')
    return preferred && (HELPERS as string[]).includes(preferred)
      ? (preferred as PackageHelper)
      : null
  }

  async function helperCandidates(): Promise<PackageHelper[]> {
    const preferred = await configuredHelper()
    if (preferred) return [preferred]
    if (detectedHelper) return [detectedHelper]
    return HELPERS
  }

  async function resolveHelper(): Promise<PackageHelper> {
    return (await configuredHelper()) ?? detectedHelper ?? 'yay'
  }

  /** Validates name/repo and returns `repo/name` (or `name`), throwing on invalid input. */
  function resolveTarget(target: PackageTarget | InfoPayload | null | undefined): string {
    const name = (target?.name ?? '').trim()
    const repo = (target?.repo ?? '').trim()
    if (!isValidPackageName(name) || (repo && !isValidRepoName(repo))) {
      throw new Error(t('error.invalidName'))
    }
    return repo ? `${repo}/${name}` : name
  }

  /** Which update tools exist (cachy-update, arch-update, yay, fwupdmgr, …). Probed once. */
  function detectUpdateTools(): Promise<Set<string>> {
    updateTools ??= core.shell
      .exec('sh', ['-c', UPDATE_TOOLS_DETECT_SCRIPT])
      .then(
        (res) =>
          new Set(
            res.stdout
              .split('\n')
              .map((l) => l.trim())
              .filter(Boolean)
          )
      )
      .catch((err) => {
        core.logger.warn('packages: update tool detection failed', err)
        updateTools = null
        return new Set<string>()
      })
    return updateTools
  }

  function systemSubtitle(tools: Set<string>): string {
    for (const tool of ['cachy-update', 'arch-update']) {
      if (tools.has(tool)) return t('provider.system.archUpdate', { tool })
    }
    for (const helper of ['yay', 'paru']) {
      if (tools.has(helper)) return t('provider.system.helper', { tool: `${helper} -Syu` })
    }
    return t('provider.system.pacman')
  }

  /** Kinds whose tool is installed (the system update always has a fallback). */
  function isAvailable(kind: UpdateKind, tools: Set<string>): boolean {
    if (kind === 'firmware') return tools.has('fwupdmgr')
    if (kind === 'flatpak') return tools.has('flatpak')
    return true
  }

  async function updateItems(text: string): Promise<ProviderItem[]> {
    const kinds = matchUpdateKinds(text)
    if (kinds.length === 0) return []
    const tools = await detectUpdateTools()
    const available = kinds.filter((kind) => isAvailable(kind, tools))
    return available.map((kind) => ({
      id: EXT_ID,
      title: t(`provider.${kind}.title`),
      subtitle: kind === 'system' ? systemSubtitle(tools) : t(`provider.${kind}.subtitle`),
      icon: UPDATE_ICONS[kind],
      execute: { channel: 'update', payload: { kind } },
      confidence: available.length === 1 ? 0.9 : 0.6,
    }))
  }

  /** Pending updates from arch-update's last check, or null when it has none on record. */
  async function readArchUpdateState(): Promise<number | null> {
    try {
      const res = await core.shell.exec('sh', ['-c', ARCH_UPDATE_STATE_SCRIPT], {
        maxBuffer: MAX_BUFFER,
      })
      return res.code === 0 ? parseUpdates(res.stdout).size : null
    } catch {
      return null
    }
  }

  /** Home glance: "12 updates" from cached data only — never a sync or checkupdates run. */
  async function glanceItems(): Promise<ProviderItem[]> {
    if (!glanceCache || Date.now() - glanceCache.at >= GLANCE_TTL_MS) {
      glanceCache = { count: await readArchUpdateState(), at: Date.now() }
    }
    const count = glanceCache.count
    if (!count) return []
    return [
      {
        id: EXT_ID,
        title: t('glance.updates', { count }, count),
        glanceShort: String(count),
        subtitle: t('glance.subtitle'),
        icon: UPDATE_ICONS.system,
        execute: { channel: 'openUpdates', payload: {} },
      },
    ]
  }

  /** Runs `script` in a terminal under the Nuxy logo and `title`; `targets` go after `--`. */
  function runInTerminal(
    script: string,
    title: string,
    prompt: string,
    targets: string[]
  ): Promise<void> {
    return openInTerminal(core, {
      script,
      title,
      prompt,
      targets,
      noTerminalMessage: t('error.noTerminal'),
      logTag: 'packages',
    })
  }

  /** Narrows "installed" to the right repo for names that several repos claim. */
  async function resolveInstalledSources(groups: PackageGroup[]): Promise<PackageGroup[]> {
    const ambiguous = groups
      .filter((g) => g.sources.filter((src) => src.installed).length > 1)
      .map((g) => g.name)
    if (ambiguous.length === 0) return groups
    try {
      // Exits 1 if any name is missing but still prints the ones it found.
      const res = await core.shell.exec('pacman', ['-Q', '--', ...ambiguous])
      return applyInstalledVersions(groups, parseQueryOutput(res.stdout))
    } catch (err) {
      core.logger.warn('pacman -Q failed; keeping per-name installed flags', err)
      return groups
    }
  }

  core.ipc.handle('search', async (payload: unknown): Promise<SearchResult> => {
    const query = ((payload as SearchPayload | null)?.query ?? '').trim()
    // "mpv, ffmpeg" lists both; spaces inside a group stay AND terms for -Ss.
    const groups = splitQueryGroups(query)
    if (groups.length === 0) return { helper: null, packages: [] }

    const runSearch = (helper: string, terms: string[]) =>
      core.shell.exec(helper, ['-Ss', '--', ...terms], { maxBuffer: MAX_BUFFER })

    for (const helper of await helperCandidates()) {
      let first: ExecResult
      try {
        first = await runSearch(helper, groups[0])
      } catch (err) {
        if (isEnoent(err)) continue
        throw err
      }
      detectedHelper = helper
      const results = [first]
      for (const terms of groups.slice(1)) results.push(await runSearch(helper, terms))

      // Each group keeps its own ranking (exact name first); later groups never
      // repeat a package, and every group gets a fair share of the result cap.
      const perGroup = Math.ceil(MAX_RESULTS / groups.length)
      const seen = new Set<string>()
      const merged: PackageGroup[] = []
      results.forEach((res, i) => {
        // pacman/yay exit 1 when nothing matches — that is an empty result, not an error.
        if (res.code !== 0 && !res.stdout.trim()) {
          if (res.code !== 1)
            core.logger.warn('package search failed', { helper, stderr: res.stderr })
          return
        }
        const ranked = rankPackages(parseSearchOutput(res.stdout), groups[i].join(' '))
        for (const pkg of groupPackages(ranked).slice(0, perGroup)) {
          if (seen.has(pkg.name)) continue
          seen.add(pkg.name)
          merged.push(pkg)
        }
      })
      const packages = await resolveInstalledSources(merged.slice(0, MAX_RESULTS))
      return { helper, packages }
    }
    throw new Error(t('error.noHelper'))
  })

  core.ipc.handle('info', async (payload: unknown): Promise<InfoResult> => {
    const target = resolveTarget(payload as InfoPayload | null)
    const helper = await resolveHelper()
    // C locale keeps the `Key : value` labels stable regardless of the user's language.
    const res = await core.shell.exec('env', ['LC_ALL=C', helper, '-Si', '--', target], {
      maxBuffer: MAX_BUFFER,
    })
    if (res.code !== 0) {
      throw new Error(res.stderr?.trim() || `${helper} -Si exited with code ${res.code}`)
    }
    return { fields: parseInfoOutput(res.stdout) }
  })

  /** package → categories, via the .desktop files it owns. Best effort. */
  async function loadCategories(): Promise<Map<string, string[]>> {
    const byPackage = new Map<string, string[]>()
    try {
      const grep = await core.shell.exec('sh', ['-c', DESKTOP_CATEGORIES_SCRIPT], {
        maxBuffer: MAX_BUFFER,
      })
      const byFile = parseDesktopCategories(grep.stdout)
      if (byFile.size === 0) return byPackage
      const owners = await core.shell.exec(
        'env',
        ['LC_ALL=C', 'pacman', '-Qo', '--', ...byFile.keys()],
        { maxBuffer: MAX_BUFFER }
      )
      for (const [file, pkg] of parseOwners(owners.stdout)) {
        const merged = new Set([...(byPackage.get(pkg) ?? []), ...(byFile.get(file) ?? [])])
        byPackage.set(pkg, [...merged])
      }
    } catch (err) {
      core.logger.warn('packages: category lookup failed', err)
    }
    return byPackage
  }

  // Cheap change check for the tool's focus / periodic sync: the local DB dir's mtime
  // changes on every install / remove, so `installed` (pacman -Qi, ~0.7 s) only reruns then.
  core.ipc.handle('installedStamp', async (): Promise<string | null> => {
    const res = await core.shell.exec('stat', ['-c', '%Y', PACMAN_LOCAL_DB])
    const stamp = res.stdout.trim()
    return res.code === 0 && stamp ? stamp : null
  })

  core.ipc.handle('installed', async (): Promise<InstalledResult> => {
    const [qi, sl, orphans, categories] = await Promise.all([
      core.shell.exec('env', ['LC_ALL=C', 'pacman', '-Qi'], { maxBuffer: MAX_BUFFER }),
      core.shell.exec('env', ['LC_ALL=C', 'pacman', '-Sl'], { maxBuffer: MAX_BUFFER }),
      // Exits 1 when there are no orphans.
      core.shell.exec('pacman', ['-Qdtq'], { maxBuffer: MAX_BUFFER }),
      loadCategories(),
    ])
    if (qi.code !== 0) throw new Error(qi.stderr?.trim() || 'pacman -Qi failed')
    const repos = parseSyncInstalledRepos(sl.stdout)
    const orphanSet = new Set(
      orphans.stdout
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
    )
    const packages: InstalledPackage[] = parseInstalledOutput(qi.stdout).map((p) => {
      const repo = repos.get(p.name)
      return {
        ...p,
        repo: repo ?? 'aur',
        foreign: repo === undefined,
        orphan: orphanSet.has(p.name),
        categories: categories.get(p.name) ?? [],
      }
    })
    return { packages }
  })

  core.ipc.handle('updates', async (): Promise<UpdatesResult> => {
    const updates: Record<string, { current: string; latest: string }> = {}
    let repo: ExecResult
    try {
      // Safe: syncs into a temporary database, never a partial upgrade. Exit 2 = none.
      repo = await core.shell.exec('checkupdates', [], { maxBuffer: MAX_BUFFER })
    } catch (err) {
      if (isEnoent(err)) throw new Error(t('error.noCheckupdates'))
      throw err
    }
    for (const [name, info] of parseUpdates(repo.stdout)) updates[name] = info

    const helper = await resolveHelper()
    if (helper !== 'pacman') {
      try {
        const aur = await core.shell.exec(helper, ['-Qua'], { maxBuffer: MAX_BUFFER })
        for (const [name, info] of parseUpdates(aur.stdout)) updates[name] = info
      } catch (err) {
        if (!isEnoent(err)) core.logger.warn('packages: AUR update check failed', err)
      }
    }
    glanceCache = { count: Object.keys(updates).length, at: Date.now() }
    return { updates }
  })

  core.ipc.handle('install', async (payload: unknown): Promise<void> => {
    const many = (payload as InstallManyPayload | null)?.targets
    const list = many ?? [payload as InstallPayload]
    if (list.length === 0) throw new Error(t('error.invalidName'))
    // Qualify with the repo so the exact entry the user picked is installed.
    const targets = list.map(resolveTarget)
    const helper = await resolveHelper()
    core.logger.info(`packages: installing ${targets.join(' ')} via ${helper}`)
    const title = t('terminal.install', { targets: list.map((p) => p.name).join(', ') })
    await runInTerminal(buildInstallScript(helper), title, t('install.pressEnter'), targets)
  })

  core.ipc.handle('remove', async (payload: unknown): Promise<void> => {
    const names = ((payload as RemovePayload | null)?.names ?? []).map((n) => String(n).trim())
    if (names.length === 0 || !names.every(isValidPackageName)) {
      throw new Error(t('error.invalidName'))
    }
    core.logger.info(`packages: removing ${names.join(' ')}`)
    const title = t('terminal.remove', { targets: names.join(', ') })
    await runInTerminal(buildRemoveScript(), title, t('remove.pressEnter'), names)
  })

  core.ipc.handle(
    'eval',
    async (payload: unknown): Promise<{ items: ProviderItem[] }> => {
      const p = (payload ?? {}) as Partial<ProviderEvalPayload>
      if (p.glance) return { items: await glanceItems() }
      return { items: await updateItems(p.text ?? '') }
    },
    { expose: 'public' }
  )

  // Public: the omnibar actions run it. Only opens an interactive terminal — every
  // updater asks for confirmation (and sudo) itself before changing anything.
  core.ipc.handle(
    'update',
    async (payload: unknown): Promise<void> => {
      const kind = (payload as UpdatePayload | null)?.kind ?? 'system'
      if (!UPDATE_KINDS.includes(kind)) throw new Error(t('error.invalidUpdateKind'))
      if (kind !== 'system' && !isAvailable(kind, await detectUpdateTools())) {
        throw new Error(t(kind === 'firmware' ? 'error.noFwupd' : 'error.noFlatpak'))
      }
      core.logger.info(`packages: starting ${kind} update`)
      await runInTerminal(
        buildUpdateScript(kind),
        t(`terminal.update.${kind}`),
        t('update.pressEnter'),
        []
      )
      // The count is stale now; the next glance re-reads arch-update's state.
      glanceCache = null
    },
    { expose: 'public' }
  )

  core.ipc.handle(
    'openUpdates',
    async (): Promise<OpenToolResult> => ({ toolId: EXT_ID, query: '@updates' }),
    { expose: 'public' }
  )

  // Private: a partial upgrade, only after the tool's warning was acknowledged.
  core.ipc.handle('updateSelected', async (payload: unknown): Promise<void> => {
    const list = (payload as UpdateSelectedPayload | null)?.targets ?? []
    if (list.length === 0) throw new Error(t('error.invalidName'))
    const targets = list.map(resolveTarget)
    const helper = await resolveHelper()
    core.logger.info(`packages: updating only ${targets.join(' ')} via ${helper}`)
    const title = t('terminal.updateSelected', { targets: list.map((p) => p.name).join(', ') })
    await runInTerminal(buildPartialUpdateScript(helper), title, t('update.pressEnter'), targets)
    glanceCache = null
  })
}
