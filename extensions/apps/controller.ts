import type { ShellAction } from '@nuxyorg/core'
import { logCaughtError, waitForKeyRelease } from '@nuxyorg/core'
import { setToolSearchPlaceholder, BaseExtensionController } from '@nuxyorg/extension-sdk'
import { pairedKeyAction } from '../ui-default/src/hooks/paired-key-action.ts'
import type { AppsSection, IconsResult, ListedApp, ListResult } from './types.ts'
import {
  normalizeSection,
  SECTION_ALL,
  SECTION_FAVORITES,
  sidebarSections,
} from './utils/filter.ts'
import { invoke } from './utils/ipc.ts'

export const KEY_RELEASE_TIMEOUT_MS = 3000
/** Background catalog rescan period while Apps is open and the window has focus. */
export const AUTO_SYNC_INTERVAL_MS = 60_000
const EXT_ID = 'com.nuxy.apps'
/** How many icon ids to request per IPC round-trip. */
const ICON_CHUNK = 32

export type AppsFocus = 'sidebar' | 'list'

export interface AppsState {
  apps: ListedApp[]
  categories: string[]
  section: AppsSection
  focus: AppsFocus
  query: string
  selectedIndex: number
  sidebarIndex: number
  loading: boolean
  error: string | null
  /** Desktop id → data URL. */
  iconUrls: Record<string, string>
  /** Right-panel slide: 1 = down the rail, -1 = up. Cleared after the WAAPI ends. */
  slideDir: 1 | -1 | null
}

function listCacheKey(section: AppsSection, query: string): string {
  return `${normalizeSection(section)}\0${query}`
}

function sameApps(a: ListedApp[], b: ListedApp[]): boolean {
  return a.length === b.length && a.every((app, i) => app.id === b[i]!.id)
}

export class AppsController extends BaseExtensionController<AppsState> {
  private iconGen = 0
  /** Bumped on every list fetch so late IPC replies cannot overwrite a newer section. */
  private listGen = 0
  /** Last successful list per section+query — restored immediately on rail revisit. */
  private listCache = new Map<string, ListedApp[]>()
  /** True while a background rescan is in flight (focus + interval can fire together). */
  private syncing = false

  constructor(onUpdate: () => void) {
    super(
      EXT_ID,
      {
        apps: [],
        categories: [],
        section: SECTION_ALL,
        focus: 'list',
        query: '',
        selectedIndex: -1,
        sidebarIndex: 1, // All
        loading: true,
        error: null,
        iconUrls: {},
        slideDir: null,
      },
      onUpdate
    )
  }

  connect(): void {
    if (!window.core?.ipc) {
      logCaughtError(EXT_ID, new Error('window.core.ipc is not available'))
      return
    }
    this.syncSearchPlaceholder()
    void this.reload().then(() => this.sync())
    this.bindKeyboard()
    this.bindAutoSync()
  }

  /**
   * Background rescan so installs/uninstalls (e.g. from the uninstall terminal) show up
   * without Ctrl+R. Keeps the current list and icons on screen while it runs.
   */
  async sync(): Promise<void> {
    if (this.syncing) return
    this.syncing = true
    try {
      await this.reload({ refresh: true, soft: true })
    } finally {
      this.syncing = false
    }
  }

  disconnect(): void {
    this.cleanups.forEach((fn) => fn())
    this.cleanups = []
    this.t.destroy()
    window.core?.shell?.registerShellActions(null)
    window.core?.shell?.controlOmniBar('show')
  }

  syncSearchPlaceholder(): void {
    setToolSearchPlaceholder(this.t.t, 'search.placeholder')
  }

  get sections(): AppsSection[] {
    return sidebarSections(this.state.categories)
  }

  sectionLabel(section: AppsSection): string {
    if (section === SECTION_FAVORITES) return this.t.t('section.favorites')
    if (section === SECTION_ALL) return this.t.t('section.all')
    return section
  }

  setQuery(query: string): void {
    if (this.state.query === query) return
    const cached = this.listCache.get(listCacheKey(this.state.section, query))
    this.store.setState({
      query,
      selectedIndex: -1,
      focus: 'list',
      ...(cached ? { apps: cached, loading: false } : { apps: [], loading: true }),
    })
    this.reload()
    window.core?.shell?.controlOmniBar('show')
    window.core?.shell?.refreshShellActions()
  }

  setSelectedIndex(index: number | ((prev: number) => number)): void {
    const next = typeof index === 'function' ? index(this.state.selectedIndex) : index
    this.store.setState({ selectedIndex: next, focus: 'list' })
    window.core?.shell?.controlOmniBar(next >= 0 ? 'hide' : 'show')
    window.core?.shell?.refreshShellActions()
  }

  get selectedApp(): ListedApp | null {
    const { apps, selectedIndex } = this.state
    return selectedIndex >= 0 ? (apps[selectedIndex] ?? null) : null
  }

  selectSection(section: AppsSection, opts?: { focusList?: boolean }): void {
    const next = normalizeSection(section)
    const sections = this.sections
    const sidebarIndex = Math.max(0, sections.indexOf(next))
    if (next === this.state.section && !opts?.focusList) {
      this.store.setState({ sidebarIndex, focus: 'sidebar', slideDir: null })
      window.core?.shell?.refreshShellActions()
      return
    }
    const sectionChanged = next !== this.state.section
    const prevIndex = this.state.sidebarIndex
    const slideDir: 1 | -1 | null = sectionChanged
      ? sidebarIndex > prevIndex
        ? 1
        : sidebarIndex < prevIndex
          ? -1
          : null
      : null
    const cached = sectionChanged
      ? this.listCache.get(listCacheKey(next, this.state.query))
      : undefined
    this.store.setState({
      section: next,
      sidebarIndex,
      selectedIndex: -1,
      focus: opts?.focusList ? 'list' : 'sidebar',
      slideDir,
      // Revisit: paint the last known list for this section immediately so All does not
      // flash A–Z (or empty) while list IPC is in flight. First visit: empty until fetch.
      ...(sectionChanged
        ? cached
          ? { apps: cached, loading: false }
          : { apps: [], loading: true }
        : {}),
    })
    this.reload()
    window.core?.shell?.controlOmniBar('show')
    window.core?.shell?.refreshShellActions()
  }

  clearSlideDir(): void {
    if (this.state.slideDir !== null) this.store.setState({ slideDir: null })
  }

  setSidebarIndex(index: number): void {
    const sections = this.sections
    if (sections.length === 0) return
    const clamped = Math.max(0, Math.min(index, sections.length - 1))
    if (clamped === this.state.sidebarIndex && this.state.focus === 'sidebar') return
    const section = sections[clamped]!
    // Keep focus on the rail so active-index animates + look-ahead can scroll.
    this.selectSection(section, { focusList: false })
  }

  focusSidebar(): void {
    this.store.setState({ focus: 'sidebar', selectedIndex: -1 })
    window.core?.shell?.controlOmniBar('show')
    window.core?.shell?.refreshShellActions()
  }

  focusList(): void {
    const { apps, selectedIndex } = this.state
    const next = apps.length > 0 ? Math.max(0, selectedIndex) : -1
    this.store.setState({ focus: 'list', selectedIndex: next })
    window.core?.shell?.controlOmniBar(next >= 0 ? 'hide' : 'show')
    window.core?.shell?.refreshShellActions()
  }

  async reload(opts?: { refresh?: boolean; soft?: boolean }): Promise<void> {
    const { query, section } = this.state
    const gen = ++this.listGen
    if (opts?.refresh && !opts.soft) this.listCache.clear()
    if (!opts?.refresh) this.store.setState({ loading: this.state.apps.length === 0, error: null })
    try {
      const result = await invoke<ListResult>(opts?.refresh ? 'refresh' : 'list', {
        query,
        section,
        refresh: opts?.refresh,
        ...(opts?.soft ? { soft: true } : {}),
      })
      if (gen !== this.listGen) return
      // Background sync: other sections' cached lists are stale only if the catalog changed.
      if (opts?.soft && !sameApps(this.state.apps, result.apps)) this.listCache.clear()
      this.listCache.set(listCacheKey(section, query), result.apps)
      const sections = sidebarSections(result.categories)
      let sidebarIndex = sections.indexOf(normalizeSection(this.state.section))
      if (sidebarIndex < 0) sidebarIndex = sections.indexOf(SECTION_ALL)
      if (sidebarIndex < 0) sidebarIndex = 0
      this.store.setState({
        apps: result.apps,
        categories: result.categories,
        loading: false,
        error: null,
        sidebarIndex,
        selectedIndex:
          this.state.selectedIndex >= result.apps.length
            ? Math.max(result.apps.length - 1, -1)
            : this.state.selectedIndex,
        ...(opts?.refresh && !opts.soft ? { iconUrls: {} } : {}),
      })
      window.core?.shell?.refreshShellActions()
      void this.loadIcons(result.apps)
    } catch (err) {
      if (gen !== this.listGen) return
      logCaughtError(EXT_ID, err, 'list')
      this.store.setState({
        loading: false,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  /** Lazily fetch freedesktop icons for apps that still need one. */
  private async loadIcons(apps: ListedApp[]): Promise<void> {
    const gen = ++this.iconGen
    const missing = apps.filter((a) => a.icon && !this.state.iconUrls[a.id]).map((a) => a.id)
    for (let i = 0; i < missing.length; i += ICON_CHUNK) {
      if (gen !== this.iconGen) return
      const ids = missing.slice(i, i + ICON_CHUNK)
      try {
        const batch = await invoke<IconsResult>('getIcons', { ids })
        if (gen !== this.iconGen) return
        if (!batch || Object.keys(batch).length === 0) continue
        this.store.setState({ iconUrls: { ...this.state.iconUrls, ...batch } })
      } catch (err) {
        logCaughtError(EXT_ID, err, 'getIcons')
      }
    }
  }

  async handleOpen(app: ListedApp): Promise<void> {
    try {
      await invoke('launch', { id: app.id })
      // Recents order changes on All — drop caches so the next paint is not stale.
      this.listCache.clear()
      window.core?.window?.hide?.()
    } catch (err) {
      logCaughtError(EXT_ID, err, 'launch')
      window.UI?.toast?.(this.t.t('error.launchFailed'), { type: 'error' })
    }
  }

  async handleToggleFavorite(app: ListedApp): Promise<void> {
    try {
      await invoke('toggleFavorite', { id: app.id })
      this.listCache.clear()
      await this.reload()
    } catch (err) {
      logCaughtError(EXT_ID, err, 'toggleFavorite')
    }
  }

  async handleUninstall(app: ListedApp): Promise<void> {
    try {
      await invoke('uninstall', { id: app.id })
      this.listCache.clear()
      window.UI?.toast?.(this.t.t('uninstall.opening'))
    } catch (err) {
      logCaughtError(EXT_ID, err, 'uninstall')
      const message = err instanceof Error ? err.message : this.t.t('uninstall.cannot')
      window.UI?.toast?.(message, { type: 'error' })
    }
  }

  private buildActions(): ShellAction[] {
    const { apps, selectedIndex, focus, sidebarIndex } = this.state
    const t = this.t.t
    const selected = this.selectedApp
    const sections = this.sections
    const listFocused = focus === 'list'

    return [
      pairedKeyAction({
        id: 'apps-navigate',
        label: t('actions.navigate'),
        negative: () => {
          if (focus === 'sidebar') {
            this.setSidebarIndex(sidebarIndex - 1)
            return
          }
          if (apps.length === 0) return
          this.setSelectedIndex((prev) => (prev <= 0 ? -1 : prev - 1))
        },
        positive: () => {
          if (focus === 'sidebar') {
            this.setSidebarIndex(sidebarIndex + 1)
            return
          }
          if (apps.length === 0) return
          this.setSelectedIndex((prev) => Math.min(prev + 1, apps.length - 1))
        },
      }),
      {
        id: 'apps-focus-sidebar',
        key: 'ArrowLeft',
        label: t('actions.categories'),
        activeOn: () => listFocused && sections.length > 0,
        handler: () => this.focusSidebar(),
      },
      {
        id: 'apps-focus-list',
        key: 'ArrowRight',
        label: t('actions.apps'),
        activeOn: () => focus === 'sidebar',
        handler: () => this.focusList(),
      },
      {
        id: 'apps-open',
        key: 'Enter',
        label: t('actions.open'),
        hint: '↵',
        activeOn: () =>
          (listFocused && selectedIndex >= 0) || (focus === 'sidebar' && sections.length > 0),
        handler: () => {
          if (focus === 'sidebar') {
            this.focusList()
            return
          }
          const app = this.selectedApp
          if (app) void this.handleOpen(app)
        },
      },
      {
        id: 'apps-favorite',
        key: 'p',
        modifiers: ['ctrl'],
        label: selected?.favorite ? t('actions.unfavorite') : t('actions.favorite'),
        section: 'actions',
        showInMenu: listFocused && selectedIndex >= 0,
        activeOn: () => listFocused && selectedIndex >= 0,
        handler: () => {
          const app = this.selectedApp
          if (app) void this.handleToggleFavorite(app)
        },
      },
      {
        id: 'apps-uninstall',
        key: 'Delete',
        label: t('actions.uninstall'),
        hint: 'Del',
        trigger: 'hold',
        section: 'actions',
        showInMenu: listFocused && selectedIndex >= 0,
        activeOn: () => listFocused && selectedIndex >= 0,
        handler: () => {
          const app = this.selectedApp
          if (!app) return
          void waitForKeyRelease('Delete', KEY_RELEASE_TIMEOUT_MS).then(() =>
            this.handleUninstall(app)
          )
        },
      },
      {
        id: 'apps-refresh',
        key: 'r',
        modifiers: ['ctrl'],
        label: t('actions.refresh'),
        section: 'actions',
        showInMenu: true,
        activeOn: () => true,
        handler: () => {
          void this.reload({ refresh: true })
        },
      },
    ]
  }

  /** Lives only while the Apps tool is mounted; the interval skips while the window is blurred. */
  private bindAutoSync(): void {
    const onFocus = () => void this.sync()
    window.addEventListener('focus', onFocus)
    const offShow = window.core?.window?.onShow?.(onFocus)
    const timer = setInterval(() => {
      if (typeof document.hasFocus === 'function' && !document.hasFocus()) return
      void this.sync()
    }, AUTO_SYNC_INTERVAL_MS)
    this.cleanups.push(() => {
      window.removeEventListener('focus', onFocus)
      if (typeof offShow === 'function') offShow()
      clearInterval(timer)
    })
  }

  private bindKeyboard(): void {
    window.core?.shell?.registerShellActions(() => this.buildActions())
    this.cleanups.push(() => {
      window.core?.shell?.registerShellActions(null)
    })
  }
}
