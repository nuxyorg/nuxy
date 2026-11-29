import type { ExtensionManifest, ShellAction, TemplateResult } from '@nuxyorg/core'
import { logCaughtError, render, html } from '@nuxyorg/core'
import { dualAxisKeyAction, pairedKeyAction } from '../ui-default/src/hooks/paired-key-action.ts'
import { createHorizontalBarKeyActions } from '../ui-default/src/hooks/horizontal-bar-navigation.ts'
import {
  completeToolAction,
  setToolSearchPlaceholder,
  BaseExtensionController,
} from '@nuxyorg/extension-sdk'
import manifestJson from './manifest.json'
import type {
  MetaResult,
  EpisodeResult,
  StreamResult,
  ContentType,
  EnterAction,
  StreamKindFilter,
  StreamQualityFilter,
  StreamSort,
} from './types.ts'
import {
  ENTER_ACTION_TORRENT_CLIENT,
  ENTER_ACTION_COPY_MAGNET,
  ENTER_ACTION_PLAY,
  ENTER_ACTION_COPY_LINK,
  enterActionLabelKey,
} from './utils/enter-action-options.ts'
import {
  DEFAULT_ENTER_ACTION_PRIORITY,
  resolveEffectiveActions,
} from './utils/enter-action-priority.ts'
import { handoffMagnet, isTorrentClientReady } from './utils/torrent-handoff.ts'
import { isFavorited } from './utils/favorites.ts'
import { filterEpisodes } from './utils/filter-episodes.ts'
import { applyStreamFilters } from './utils/stream-sort-filter.ts'
import { buildBreadcrumbSegments, type BreadcrumbSegment } from './utils/breadcrumb.ts'
import { parseDirectMetaId } from './utils/imdb-id.ts'
import { bindListFocus } from '../ui-default/src/hooks/list-focus.ts'

const EXT_ID = 'com.nuxy.stremio'
const POLL_INTERVAL_MS = 2000
const SEARCH_DEBOUNCE_MS = 400
const MIN_QUERY_LENGTH = 2
const manifest = manifestJson as ExtensionManifest

const KIND_FILTERS: StreamKindFilter[] = ['all', 'torrent', 'debrid']
const QUALITY_FILTERS: StreamQualityFilter[] = ['all', '1080p', '720p', '2160p']
const SORT_OPTIONS: StreamSort[] = ['default', 'seeders', 'quality', 'size']

export type View = 'meta' | 'episodes' | 'streams'
export type ChromeFocus = 'content' | 'breadcrumb' | 'toolbar'

export interface ToolbarItem {
  id: string
  label: string
}

export interface StremioState {
  query: string
  /** Last meta-view search text; kept while drilling into episodes so back restores results. */
  metaQuery: string
  view: View
  metas: MetaResult[]
  favorites: MetaResult[]
  recents: MetaResult[]
  episodes: EpisodeResult[]
  streams: StreamResult[]
  loading: boolean
  error: string | null
  actionError: string | null
  selectedIndex: number
  copiedId: string | null
  selectedMeta: MetaResult | null
  selectedEpisode: EpisodeResult | null
  selectedSeason: number | null
  streamKindFilter: StreamKindFilter
  streamQualityFilter: StreamQualityFilter
  streamSort: StreamSort
  enterActionPriority: EnterAction[]
  torrentClientReady: boolean
  chromeFocus: ChromeFocus
  breadcrumbFocusIndex: number
  toolbarFocusIndex: number
}

export class StremioController extends BaseExtensionController<StremioState> {
  private searchGen = 0
  private loadGen = 0
  private searchTimer: ReturnType<typeof setTimeout> | null = null
  private copiedTimer: ReturnType<typeof setTimeout> | null = null
  private omniPortalHost: HTMLDivElement | null = null
  private torrentClientPollTimer: ReturnType<typeof setInterval> | null = null
  private pollView: View | null = null
  /** Skips one stale empty omnibar sync from the shell after restoring a meta search on Esc. */
  private ignoreNextEmptyQuerySync = false

  setOmniPortalHost(host: HTMLDivElement | null): void {
    this.omniPortalHost = host
    if (host) window.core?.shell?.setOmniBarPortal(host)
  }

  constructor(onUpdate: () => void) {
    super(
      EXT_ID,
      {
        query: '',
        metaQuery: '',
        view: 'meta',
        metas: [],
        favorites: [],
        recents: [],
        episodes: [],
        streams: [],
        loading: false,
        error: null,
        actionError: null,
        selectedIndex: -1,
        copiedId: null,
        selectedMeta: null,
        selectedEpisode: null,
        selectedSeason: null,
        streamKindFilter: 'all',
        streamQualityFilter: 'all',
        streamSort: 'seeders',
        enterActionPriority: [...DEFAULT_ENTER_ACTION_PRIORITY],
        torrentClientReady: false,
        chromeFocus: 'content',
        breadcrumbFocusIndex: -1,
        toolbarFocusIndex: -1,
      },
      onUpdate
    )
  }

  connect(): void {
    // List focus rule: a selected row (index >= 0) disables the omnibar, -1 gives it back.
    this.cleanups.push(bindListFocus(this.store, (s) => s.selectedIndex))
    if (!window.core?.ipc) return
    this.syncSearchPlaceholder()
    this.reloadActionSettings()
    this.loadFavorites()
    this.loadRecents()
    this.pollView = this.state.view
    this.syncTorrentClientPoll()

    const offExtSettings = window.core?.events?.on('extension-settings-updated', (detail) => {
      if (detail.extId !== EXT_ID) return
      this.reloadActionSettings()
    })
    if (offExtSettings) this.cleanups.push(offExtSettings)

    this.bindKeyboard()
  }

  disconnect(): void {
    if (this.searchTimer) clearTimeout(this.searchTimer)
    if (this.copiedTimer) clearTimeout(this.copiedTimer)
    this.stopTorrentClientPoll()
    this.setOmniBarPortal(null)
    this.cleanups.forEach((fn) => fn())
    this.cleanups = []
    this.t.destroy()
    window.core?.shell?.registerShellActions(null)
  }

  syncSearchPlaceholder(): void {
    const key =
      this.state.view === 'episodes'
        ? 'episodes.filterPlaceholder'
        : this.state.view === 'streams'
          ? 'streams.filterPlaceholder'
          : 'search.placeholder'
    setToolSearchPlaceholder(this.t.t, key)
  }

  protected onStoreChange(): void {
    const viewChanged = this.pollView !== this.state.view
    if (viewChanged) {
      this.pollView = this.state.view
      this.syncTorrentClientPoll()
      this.syncSearchPlaceholder()
      this.resetChromeFocus()
    }
    this.onUpdate()
  }

  private resetChromeFocus(): void {
    this.store.setState({
      chromeFocus: 'content',
      breadcrumbFocusIndex: -1,
      toolbarFocusIndex: -1,
    })
  }

  private syncTorrentClientPoll(): void {
    if (this.state.view === 'streams') {
      this.startTorrentClientPoll()
    } else {
      this.stopTorrentClientPoll()
    }
  }

  private reloadActionSettings(): void {
    if (!window.core?.ipc) return
    window.core.ipc
      .invoke(EXT_ID, 'getActionSettings', {}, { callerExtId: EXT_ID })
      .then((res: unknown) => {
        const r = res as { success: boolean; data?: { enterActionPriority?: EnterAction[] } } | null
        if (r?.success && r.data) {
          this.store.setState({
            enterActionPriority: r.data.enterActionPriority ?? [...DEFAULT_ENTER_ACTION_PRIORITY],
          })
          window.core?.shell?.refreshShellActions()
        }
      })
      .catch((err) => logCaughtError(EXT_ID, err, 'getActionSettings'))
  }

  private startTorrentClientPoll(): void {
    if (this.torrentClientPollTimer) return
    void this.pollTorrentClientStatus()
    this.torrentClientPollTimer = setInterval(() => {
      void this.pollTorrentClientStatus()
    }, POLL_INTERVAL_MS)
  }

  private stopTorrentClientPoll(): void {
    if (this.torrentClientPollTimer) {
      clearInterval(this.torrentClientPollTimer)
      this.torrentClientPollTimer = null
    }
  }

  private async pollTorrentClientStatus(): Promise<void> {
    const ready = await isTorrentClientReady()
    if (ready === this.state.torrentClientReady) return
    this.store.setState({ torrentClientReady: ready })
    window.core?.shell?.refreshShellActions()
  }

  setQuery(query: string): void {
    if (!query.trim() && this.ignoreNextEmptyQuerySync) {
      this.ignoreNextEmptyQuerySync = false
      return
    }
    if (this.state.query === query) return

    if (this.state.view === 'episodes') {
      this.store.setState({ query, selectedIndex: -1, actionError: null })
      window.core?.shell?.refreshShellActions()
      return
    }

    if (!query.trim()) {
      this.clearMetaSearch()
      window.core?.shell?.refreshShellActions()
      return
    }

    this.store.setState({
      query,
      view: 'meta',
      selectedIndex: -1,
      episodes: [],
      streams: [],
      selectedMeta: null,
      selectedEpisode: null,
      selectedSeason: null,
      actionError: null,
    })
    this.scheduleMetaSearch()
    window.core?.shell?.refreshShellActions()
  }

  /** True when the omnibar query differs from the last submitted meta search. */
  isSearchPending(): boolean {
    const q = this.state.query.trim()
    if (this.state.view !== 'meta' || !q || q === this.state.metaQuery.trim()) return false
    return q.length >= MIN_QUERY_LENGTH || parseDirectMetaId(q) !== null
  }

  submitMetaSearch(): void {
    const query = this.state.query.trim()
    if (!query || this.state.view !== 'meta') return
    if (query.length < MIN_QUERY_LENGTH && !parseDirectMetaId(query)) return

    if (this.searchTimer) {
      clearTimeout(this.searchTimer)
      this.searchTimer = null
    }

    this.cancelSearch()
    const generation = ++this.searchGen
    this.store.setState({
      metaQuery: query,
      metas: [],
      error: null,
      loading: true,
      selectedIndex: -1,
      episodes: [],
      streams: [],
      selectedMeta: null,
      selectedEpisode: null,
      selectedSeason: null,
    })
    this.setOmniBarPortal(html`<nuxy-spinner size="sm"></nuxy-spinner>`)

    window.core.ipc
      .invoke(EXT_ID, 'searchMeta', { query }, { callerExtId: EXT_ID })
      .then((res) => {
        if (generation !== this.searchGen) return
        const r = res as { success: boolean; data?: MetaResult[]; error?: string } | null
        if (r?.success) {
          const metas = r.data ?? []
          this.store.setState({
            metas,
            loading: false,
            selectedIndex: metas.length > 0 ? 0 : -1,
          })
        } else {
          this.store.setState({ error: r?.error ?? 'Search failed', metas: [], loading: false })
        }
        this.syncOmniBarPortal()
      })
      .catch((err: Error) => {
        if (generation !== this.searchGen) return
        this.store.setState({ error: err?.message ?? 'Search failed', metas: [], loading: false })
        this.syncOmniBarPortal()
      })
  }

  private scheduleMetaSearch(immediate = false): void {
    if (this.searchTimer) clearTimeout(this.searchTimer)
    const query = this.state.query.trim()
    if (!query || this.state.view !== 'meta') {
      this.syncOmniBarPortal()
      return
    }

    const canSearch = query.length >= MIN_QUERY_LENGTH || parseDirectMetaId(query) !== null
    if (!canSearch) {
      this.syncOmniBarPortal()
      return
    }

    if (immediate) {
      this.submitMetaSearch()
      return
    }

    this.syncOmniBarPortal()
    this.searchTimer = setTimeout(() => {
      this.searchTimer = null
      this.submitMetaSearch()
    }, SEARCH_DEBOUNCE_MS)
  }

  private cancelSearch(): void {
    this.searchGen++
  }

  /** True on the meta view while the omnibar or submitted search is showing results. */
  /** Omnibar breadcrumb past the tool name: the title, then the episode (`S01E05`). */
  private screenBreadcrumb(): string[] {
    const { view, selectedMeta, selectedEpisode } = this.state
    if (view === 'meta') return [this.t.t('actions.search')]
    const crumbs = selectedMeta ? [selectedMeta.name] : []
    if (view === 'streams' && selectedEpisode) {
      const pad = (n: number) => String(n).padStart(2, '0')
      crumbs.push(`S${pad(selectedEpisode.season)}E${pad(selectedEpisode.episode)}`)
    }
    return crumbs
  }

  private isMetaSearchActive(): boolean {
    return (
      this.state.view === 'meta' &&
      (this.state.metaQuery.trim().length > 0 || this.state.query.trim().length > 0)
    )
  }

  /** True on the favorites/recents home screen. */
  isHomeScreen(): boolean {
    return this.state.view === 'meta' && !this.state.query.trim() && !this.state.metaQuery.trim()
  }

  /** Leave the meta search screen and return to the favorites home grid. */
  private clearMetaSearch(): void {
    if (this.searchTimer) clearTimeout(this.searchTimer)
    this.cancelSearch()
    this.store.setState({
      query: '',
      metaQuery: '',
      view: 'meta',
      metas: [],
      selectedIndex: -1,
      episodes: [],
      streams: [],
      selectedMeta: null,
      selectedEpisode: null,
      selectedSeason: null,
      actionError: null,
      loading: false,
      error: null,
    })
    this.setOmniBarPortal(null)
  }

  get episodeSeasons(): number[] {
    const seasons = new Set<number>()
    for (const ep of this.state.episodes) seasons.add(ep.season)
    return [...seasons].sort((a, b) => a - b)
  }

  /** Episodes visible in the list after applying season and omnibar filters. */
  get filteredEpisodes(): EpisodeResult[] {
    let episodes = filterEpisodes(this.state.episodes, this.state.query)
    if (this.state.selectedSeason !== null) {
      episodes = episodes.filter((ep) => ep.season === this.state.selectedSeason)
    }
    return episodes
  }

  /** Streams after applying kind/quality filters and sort order. */
  get filteredStreams(): StreamResult[] {
    return applyStreamFilters(
      this.state.streams,
      this.state.streamKindFilter ?? 'all',
      this.state.streamQualityFilter ?? 'all',
      this.state.streamSort ?? 'seeders'
    )
  }

  /** True when episodes filter matches nothing and the query looks like a new title search. */
  episodesOffersNewSearch(): boolean {
    if (this.state.view !== 'episodes') return false
    const q = this.state.query.trim()
    if (q.length < 3) return false
    return this.filteredEpisodes.length === 0
  }

  startNewSearchFromEpisodes(): void {
    const query = this.state.query.trim()
    if (!query) return
    this.store.setState({
      view: 'meta',
      query,
      metaQuery: '',
      metas: [],
      episodes: [],
      streams: [],
      selectedMeta: null,
      selectedEpisode: null,
      selectedSeason: null,
      selectedIndex: -1,
      error: null,
      actionError: null,
    })
    this.scheduleMetaSearch(true)
    window.core?.shell?.refreshShellActions()
  }

  setSelectedSeason(season: number | null): void {
    this.store.setState({ selectedSeason: season, selectedIndex: -1 })
    window.core?.shell?.refreshShellActions()
  }

  /** Index of the active season chip (`all` = 0). */
  seasonToolbarIndex(): number {
    const items = this.toolbarItems()
    if (items.length === 0) return 0
    if (this.state.selectedSeason === null) return 0
    const idx = items.findIndex((item) => item.id === String(this.state.selectedSeason))
    return idx >= 0 ? idx : 0
  }

  cycleSeason(delta: -1 | 1): void {
    const items = this.toolbarItems()
    if (items.length === 0) return
    const current = this.seasonToolbarIndex()
    const next = Math.min(Math.max(current + delta, 0), items.length - 1)
    if (next === current) return
    const item = items[next]!
    this.setSelectedSeason(item.id === 'all' ? null : Number(item.id))
  }

  cycleStreamKindFilter(): void {
    const current = this.state.streamKindFilter ?? 'all'
    const idx = KIND_FILTERS.indexOf(current)
    this.store.setState({
      streamKindFilter: KIND_FILTERS[(idx + 1) % KIND_FILTERS.length]!,
      selectedIndex: -1,
    })
    window.core?.shell?.refreshShellActions()
  }

  cycleStreamQualityFilter(): void {
    const current = this.state.streamQualityFilter ?? 'all'
    const idx = QUALITY_FILTERS.indexOf(current)
    this.store.setState({
      streamQualityFilter: QUALITY_FILTERS[(idx + 1) % QUALITY_FILTERS.length]!,
      selectedIndex: -1,
    })
    window.core?.shell?.refreshShellActions()
  }

  cycleStreamSort(): void {
    const current = this.state.streamSort ?? 'seeders'
    const idx = SORT_OPTIONS.indexOf(current)
    this.store.setState({
      streamSort: SORT_OPTIONS[(idx + 1) % SORT_OPTIONS.length]!,
      selectedIndex: -1,
    })
    window.core?.shell?.refreshShellActions()
  }

  setSelectedIndex(index: number | ((prev: number) => number)): void {
    const prev = this.state.selectedIndex
    const next = typeof index === 'function' ? index(prev) : index
    if (!Number.isFinite(next)) return
    if (next === prev) {
      window.core?.shell?.refreshShellActions()
      return
    }
    this.store.setState({ selectedIndex: next })
    window.core?.shell?.refreshShellActions()
  }

  /** Home screen recents excluding titles already in favorites. */
  homeRecents(): MetaResult[] {
    return this.state.recents.filter(
      (recent) => !this.state.favorites.some((fav) => fav.id === recent.id)
    )
  }

  /** Combined home grid: recents first, then favorites. */
  homeMetaList(): MetaResult[] {
    return [...this.homeRecents(), ...this.state.favorites]
  }

  /** Titles shown in the meta view: search results when querying, home lists otherwise. */
  currentMetaList(): MetaResult[] {
    if (this.state.metaQuery.trim()) return this.state.metas
    if (this.isHomeScreen()) return this.homeMetaList()
    return []
  }

  /** The list backing the active view. */
  activeList(): Array<MetaResult | EpisodeResult | StreamResult> {
    const { view } = this.state
    if (view === 'episodes') return this.filteredEpisodes
    if (view === 'streams') return this.filteredStreams
    return this.currentMetaList()
  }

  breadcrumbSegments(): BreadcrumbSegment[] {
    const { view, metaQuery, selectedMeta, selectedEpisode } = this.state
    const episodeLabel =
      selectedEpisode !== null
        ? `S${String(selectedEpisode.season).padStart(2, '0')}E${String(selectedEpisode.episode).padStart(2, '0')}`
        : null
    return buildBreadcrumbSegments({
      view,
      metaQuery,
      selectedMetaName: selectedMeta?.name ?? null,
      selectedMetaType: selectedMeta?.type ?? null,
      selectedEpisodeLabel: episodeLabel,
      onHomeScreen: this.isHomeScreen(),
    })
  }

  hasBreadcrumb(): boolean {
    return this.breadcrumbSegments().length > 0
  }

  breadcrumbNavigableCount(): number {
    const count = this.breadcrumbSegments().length
    return count > 0 ? count - 1 : 0
  }

  hasToolbar(): boolean {
    return this.toolbarItems().length > 0
  }

  toolbarMode(): 'select' | 'action' {
    return this.state.view === 'episodes' ? 'select' : 'action'
  }

  toolbarItems(): ToolbarItem[] {
    const t = this.t.t
    if (this.state.view === 'episodes' && this.episodeSeasons.length > 1) {
      return [
        { id: 'all', label: t('episodes.allSeasons') },
        ...this.episodeSeasons.map((season) => ({
          id: String(season),
          label: t('episodes.seasonShort', { season }),
        })),
      ]
    }
    if (this.state.view === 'streams') {
      const { streamKindFilter, streamQualityFilter, streamSort } = this.state
      return [
        {
          id: 'kind',
          label: t('streams.filterKind', { value: t(`streams.kind.${streamKindFilter}`) }),
        },
        {
          id: 'quality',
          label: t('streams.filterQuality', {
            value: t(`streams.quality.${streamQualityFilter}`),
          }),
        },
        {
          id: 'sort',
          label: t('streams.sortBy', { value: t(`streams.sort.${streamSort}`) }),
        },
      ]
    }
    return []
  }

  toolbarValue(): string {
    if (this.state.view === 'episodes') {
      return this.state.selectedSeason === null ? 'all' : String(this.state.selectedSeason)
    }
    return ''
  }

  moveChromeFocus(direction: 'up' | 'down'): void {
    const zones: ChromeFocus[] = []
    if (this.hasBreadcrumb()) zones.push('breadcrumb')
    if (this.hasToolbar()) zones.push('toolbar')
    zones.push('content')

    const current = zones.includes(this.state.chromeFocus) ? this.state.chromeFocus : 'content'
    const idx = zones.indexOf(current)
    const nextIdx = direction === 'up' ? Math.max(0, idx - 1) : Math.min(zones.length - 1, idx + 1)
    const next = zones[nextIdx] ?? 'content'

    if (next === 'breadcrumb') {
      this.store.setState({
        chromeFocus: 'breadcrumb',
        breadcrumbFocusIndex: 0,
        toolbarFocusIndex: -1,
      })
    } else if (next === 'toolbar') {
      this.store.setState({
        chromeFocus: 'toolbar',
        toolbarFocusIndex: 0,
        breadcrumbFocusIndex: -1,
        selectedIndex: -1,
      })
    } else {
      this.store.setState({
        chromeFocus: 'content',
        breadcrumbFocusIndex: -1,
        toolbarFocusIndex: -1,
        selectedIndex: this.activeList().length > 0 ? Math.max(this.state.selectedIndex, 0) : -1,
      })
    }
    window.core?.shell?.refreshShellActions()
  }

  setBreadcrumbFocusIndex(index: number | ((prev: number) => number)): void {
    const prev = this.state.breadcrumbFocusIndex
    const next = typeof index === 'function' ? index(prev) : index
    const max = Math.max(0, this.breadcrumbNavigableCount() - 1)
    this.store.setState({ breadcrumbFocusIndex: Math.min(Math.max(next, 0), max) })
    window.core?.shell?.refreshShellActions()
  }

  setToolbarFocusIndex(index: number | ((prev: number) => number)): void {
    const prev = this.state.toolbarFocusIndex
    const next = typeof index === 'function' ? index(prev) : index
    const max = Math.max(0, this.toolbarItems().length - 1)
    this.store.setState({ toolbarFocusIndex: Math.min(Math.max(next, 0), max) })
    window.core?.shell?.refreshShellActions()
  }

  activateToolbarItem(index: number): void {
    const item = this.toolbarItems()[index]
    if (!item) return
    if (this.toolbarMode() === 'select') {
      this.setSelectedSeason(item.id === 'all' ? null : Number(item.id))
      return
    }
    if (item.id === 'kind') this.cycleStreamKindFilter()
    else if (item.id === 'quality') this.cycleStreamQualityFilter()
    else if (item.id === 'sort') this.cycleStreamSort()
  }

  activateBreadcrumbFocus(): void {
    const segments = this.breadcrumbSegments()
    const idx = this.state.breadcrumbFocusIndex
    const segment = segments[idx]
    if (!segment || idx >= segments.length - 1) return
    this.navigateBreadcrumb(segment.depth)
  }

  selectToolbarValue(id: string): void {
    if (this.toolbarMode() === 'select') {
      this.setSelectedSeason(id === 'all' ? null : Number(id))
      return
    }
    const index = this.toolbarItems().findIndex((item) => item.id === id)
    if (index >= 0) this.activateToolbarItem(index)
  }

  navigateBreadcrumb(depth: number): void {
    const { view, selectedMeta } = this.state
    if (depth === 0) {
      if (view === 'streams' && selectedMeta?.type === 'movie') {
        this.goBack()
        return
      }
      if (view === 'episodes' || view === 'streams') {
        const restore = this.metaSearchRestorePatch()
        if (restore.query.trim()) this.ignoreNextEmptyQuerySync = true
        this.store.setState({
          view: 'meta',
          episodes: [],
          streams: [],
          selectedMeta: null,
          selectedEpisode: null,
          selectedSeason: null,
          error: null,
          ...restore,
        })
        window.core?.shell?.controlOmniBar('show')
        window.core?.shell?.refreshShellActions()
      }
      return
    }

    if (depth === 1) {
      if (view === 'streams' && selectedMeta?.type === 'series') {
        this.store.setState({
          view: 'episodes',
          streams: [],
          selectedEpisode: null,
          selectedIndex: -1,
          error: null,
        })
        window.core?.shell?.refreshShellActions()
      }
      return
    }
  }

  showTorrentClientHint(): boolean {
    if (this.state.view !== 'streams' || this.state.torrentClientReady) return false
    return this.state.streams.some((stream) => stream.kind === 'torrent')
  }

  // ── Favorites & recents ─────────────────────────────────────────────────

  private loadFavorites(): void {
    if (!window.core?.ipc) return
    window.core.ipc
      .invoke(EXT_ID, 'getFavorites', {}, { callerExtId: EXT_ID })
      .then((res: unknown) => {
        const r = res as { success: boolean; data?: MetaResult[] } | null
        if (r?.success) {
          this.store.setState({ favorites: r.data ?? [] })
          window.core?.shell?.refreshShellActions()
        }
      })
      .catch((err) => logCaughtError(EXT_ID, err, 'getFavorites'))
  }

  private loadRecents(): void {
    if (!window.core?.ipc) return
    window.core.ipc
      .invoke(EXT_ID, 'getRecents', {}, { callerExtId: EXT_ID })
      .then((res: unknown) => {
        const r = res as { success: boolean; data?: MetaResult[] } | null
        if (r?.success) {
          this.store.setState({ recents: r.data ?? [] })
          window.core?.shell?.refreshShellActions()
        }
      })
      .catch((err) => logCaughtError(EXT_ID, err, 'getRecents'))
  }

  private recordRecent(meta: MetaResult): void {
    window.core.ipc
      .invoke(EXT_ID, 'addRecent', { meta }, { callerExtId: EXT_ID })
      .then((res: unknown) => {
        const r = res as { success: boolean; data?: { recents: MetaResult[] } } | null
        if (r?.success && r.data) {
          this.store.setState({ recents: r.data.recents })
        }
      })
      .catch((err) => logCaughtError(EXT_ID, err, 'addRecent'))
  }

  favoriteTarget(): MetaResult | null {
    if (this.state.view !== 'meta') return null
    const list = this.isHomeScreen() ? this.homeMetaList() : this.currentMetaList()
    return list[this.state.selectedIndex] ?? null
  }

  isSelectedFavorited(): boolean {
    const meta = this.favoriteTarget()
    return meta ? isFavorited(this.state.favorites, meta.id) : false
  }

  toggleSelectedFavorite(): void {
    const meta = this.favoriteTarget()
    if (!meta) return
    window.core.ipc
      .invoke(EXT_ID, 'toggleFavorite', { meta }, { callerExtId: EXT_ID })
      .then((res: unknown) => {
        const r = res as { success: boolean; data?: { favorites: MetaResult[] } } | null
        if (!r?.success || !r.data) return
        this.store.setState({ favorites: r.data.favorites })
        const len = this.currentMetaList().length
        if (this.state.view === 'meta' && this.state.selectedIndex >= len) {
          this.store.setState({ selectedIndex: len - 1 })
        }
        window.core?.shell?.refreshShellActions()
      })
      .catch((err) => logCaughtError(EXT_ID, err, 'toggleFavorite'))
  }

  // ── Navigation ──────────────────────────────────────────────────────────

  openSelected(): void {
    const idx = this.state.selectedIndex
    if (idx < 0) return
    if (this.state.view === 'meta') {
      const list = this.isHomeScreen() ? this.homeMetaList() : this.currentMetaList()
      const meta = list[idx]
      if (meta) this.openMeta(meta)
    } else if (this.state.view === 'episodes') {
      const ep = this.filteredEpisodes[idx]
      if (ep) this.openEpisode(ep)
    }
  }

  openMeta(meta: MetaResult): void {
    this.recordRecent(meta)
    this.store.setState({ selectedMeta: meta, actionError: null })
    if (meta.type === 'series') {
      this.loadEpisodes(meta)
    } else {
      this.loadStreams('movie', meta.id)
    }
  }

  openEpisode(ep: EpisodeResult): void {
    this.store.setState({ selectedEpisode: ep })
    this.loadStreams('series', ep.id)
  }

  /** Restore omnibar text and grid selection when Esc returns to a prior meta search. */
  private metaSearchRestorePatch(): Pick<StremioState, 'query' | 'selectedIndex'> {
    const { metaQuery, selectedMeta, metas } = this.state
    if (!metaQuery.trim() || metas.length === 0) {
      return { query: this.state.query, selectedIndex: -1 }
    }
    const idx = selectedMeta ? metas.findIndex((m) => m.id === selectedMeta.id) : -1
    return {
      query: metaQuery,
      selectedIndex: idx >= 0 ? idx : -1,
    }
  }

  goBack(): void {
    const { view, selectedMeta } = this.state
    const restore = view === 'episodes' || view === 'streams' ? this.metaSearchRestorePatch() : null
    if (restore?.query.trim()) {
      this.ignoreNextEmptyQuerySync = true
    }
    if (view === 'streams') {
      if (selectedMeta?.type === 'series') {
        this.store.setState({
          view: 'episodes',
          streams: [],
          selectedEpisode: null,
          selectedIndex: -1,
          error: null,
        })
      } else {
        this.store.setState({
          view: 'meta',
          streams: [],
          selectedMeta: null,
          error: null,
          ...(restore ?? { selectedIndex: -1 }),
        })
      }
    } else if (view === 'episodes') {
      this.store.setState({
        view: 'meta',
        episodes: [],
        selectedMeta: null,
        selectedSeason: null,
        error: null,
        ...(restore ?? { selectedIndex: -1 }),
      })
    } else if (view === 'meta' && this.isMetaSearchActive()) {
      this.clearMetaSearch()
      window.core?.shell?.controlOmniBar('clear')
    }
    window.core?.shell?.controlOmniBar('show')
    window.core?.shell?.refreshShellActions()
  }

  private loadEpisodes(meta: MetaResult): void {
    const gen = ++this.loadGen
    this.store.setState({
      loading: true,
      error: null,
      episodes: [],
      selectedSeason: null,
      selectedIndex: -1,
    })
    this.setOmniBarPortal(html`<nuxy-spinner size="sm"></nuxy-spinner>`)
    window.core.ipc
      .invoke(EXT_ID, 'getSeriesEpisodes', { id: meta.id }, { callerExtId: EXT_ID })
      .then((res) => {
        if (gen !== this.loadGen) return
        const r = res as { success: boolean; data?: EpisodeResult[]; error?: string } | null
        if (r?.success) {
          const episodes = r.data ?? []
          this.store.setState({
            episodes,
            view: 'episodes',
            loading: false,
            query: '',
            selectedIndex: episodes.length > 0 ? 0 : -1,
          })
        } else {
          this.store.setState({ error: r?.error ?? 'Failed to load episodes', loading: false })
        }
        window.core?.shell?.controlOmniBar('clear')
        window.core?.shell?.controlOmniBar('show')
        this.setOmniBarPortal(null)
        this.syncSearchPlaceholder()
        window.core?.shell?.refreshShellActions()
      })
      .catch((err: Error) => {
        if (gen !== this.loadGen) return
        this.store.setState({ error: err?.message ?? 'Failed to load episodes', loading: false })
        this.setOmniBarPortal(null)
      })
  }

  private loadStreams(type: ContentType, id: string): void {
    const gen = ++this.loadGen
    this.store.setState({
      loading: true,
      error: null,
      streams: [],
      streamKindFilter: 'all',
      streamQualityFilter: 'all',
      streamSort: 'seeders',
      selectedIndex: -1,
    })
    this.setOmniBarPortal(html`<nuxy-spinner size="sm"></nuxy-spinner>`)
    window.core.ipc
      .invoke(EXT_ID, 'getStreams', { type, id }, { callerExtId: EXT_ID })
      .then((res) => {
        if (gen !== this.loadGen) return
        const r = res as { success: boolean; data?: StreamResult[]; error?: string } | null
        if (r?.success) {
          const streams = r.data ?? []
          const filtered = applyStreamFilters(streams, 'all', 'all', 'seeders')
          this.store.setState({
            streams,
            view: 'streams',
            loading: false,
            selectedIndex: filtered.length > 0 ? 0 : -1,
          })
        } else {
          this.store.setState({ error: r?.error ?? 'Failed to load streams', loading: false })
        }
        window.core?.shell?.controlOmniBar('show')
        this.setOmniBarPortal(null)
        this.syncSearchPlaceholder()
        window.core?.shell?.refreshShellActions()
      })
      .catch((err: Error) => {
        if (gen !== this.loadGen) return
        this.store.setState({ error: err?.message ?? 'Failed to load streams', loading: false })
        this.setOmniBarPortal(null)
      })
  }

  // ── Stream actions ──────────────────────────────────────────────────────

  private effectiveActions(stream: StreamResult) {
    return resolveEffectiveActions(this.state.enterActionPriority, {
      kind: stream.kind,
      torrentClientReady: this.state.torrentClientReady,
    })
  }

  private flashCopied(id: string): void {
    this.store.setState({ copiedId: id })
    if (this.copiedTimer) clearTimeout(this.copiedTimer)
    this.copiedTimer = setTimeout(() => this.store.setState({ copiedId: null }), 2000)
  }

  executeStreamAction(action: EnterAction, stream: StreamResult): void {
    switch (action) {
      case ENTER_ACTION_TORRENT_CLIENT:
        if (!stream.magnet) return
        void handoffMagnet(stream.magnet).then((outcome) => {
          if (!outcome.ok) this.store.setState({ actionError: outcome.error ?? 'Handoff failed' })
          else this.store.setState({ actionError: null })
        })
        break
      case ENTER_ACTION_COPY_MAGNET:
        if (!stream.magnet) return
        this.copyText(stream.magnet, stream.id, false)
        break
      case ENTER_ACTION_PLAY:
        if (!stream.url) return
        window.core.ipc
          .invoke(EXT_ID, 'openExternal', { url: stream.url }, { callerExtId: EXT_ID })
          .then(() => {
            this.store.setState({ actionError: null })
            completeToolAction(manifest)
          })
          .catch((err) => logCaughtError(EXT_ID, err, 'openExternal'))
        break
      case ENTER_ACTION_COPY_LINK:
        if (!stream.url) return
        this.copyText(stream.url, stream.id, true)
        break
    }
  }

  private copyText(text: string, id: string, complete: boolean): void {
    window.core.ipc
      .invoke(EXT_ID, 'copyText', { text }, { callerExtId: EXT_ID })
      .then(() => {
        this.flashCopied(id)
        if (complete) completeToolAction(manifest)
      })
      .catch((err) => logCaughtError(EXT_ID, err, 'copyText'))
  }

  // ── Omnibar portal / search ───────────────────────────────────────────────

  private syncOmniBarPortal(): void {
    if (this.state.loading) return
    if (this.isSearchPending()) {
      this.setOmniBarPortal(html`<nuxy-kbd keys="↵"></nuxy-kbd>`)
      return
    }
    if (this.state.view === 'meta') {
      this.setOmniBarPortal(null)
    }
  }

  private setOmniBarPortal(template: TemplateResult | null): void {
    const shell = window.core?.shell
    if (!shell || !this.omniPortalHost) return
    if (!template) {
      render(html``, this.omniPortalHost)
      shell.setOmniBarPortal(null)
      return
    }
    shell.setOmniBarPortal(this.omniPortalHost)
    render(template, this.omniPortalHost)
  }

  // ── Keyboard actions ──────────────────────────────────────────────────────

  getKeyActions(): ShellAction[] {
    return this.buildActions()
  }

  private selectedStream(): StreamResult | null {
    if (this.state.view !== 'streams') return null
    const idx = this.state.selectedIndex
    if (idx < 0) return null
    return this.filteredStreams[idx] ?? null
  }

  private buildEnterAction(variant: 'enter' | 'shiftEnter'): ShellAction | null {
    const t = this.t.t
    const isEnter = variant === 'enter'

    if (isEnter && this.state.chromeFocus === 'breadcrumb') {
      return {
        id: 'stremio-chrome-enter',
        key: 'Enter',
        label: t('actions.open'),
        section: 'actions',
        showInMenu: true,
        activeOn: () => this.state.breadcrumbFocusIndex < this.breadcrumbNavigableCount(),
        handler: () => this.activateBreadcrumbFocus(),
      }
    }

    if (isEnter && this.state.chromeFocus === 'toolbar') {
      return {
        id: 'stremio-chrome-enter',
        key: 'Enter',
        label: this.toolbarMode() === 'select' ? t('actions.select') : t('actions.cycleFilter'),
        section: 'actions',
        showInMenu: true,
        activeOn: () => this.state.toolbarFocusIndex >= 0,
        handler: () => this.activateToolbarItem(this.state.toolbarFocusIndex),
      }
    }

    if (this.state.chromeFocus !== 'content') return null

    if (this.state.view === 'episodes' && this.episodesOffersNewSearch()) {
      if (!isEnter) return null
      return {
        id: 'stremio-enter',
        key: 'Enter',
        label: t('actions.searchNewTitle'),
        hint: '↵',
        activeOn: () => true,
        handler: () => this.startNewSearchFromEpisodes(),
      }
    }

    if (this.state.view !== 'streams') {
      if (!isEnter) return null
      const pending = this.isSearchPending()
      return {
        id: 'stremio-enter',
        key: 'Enter',
        label: pending ? t('actions.search') : t('actions.open'),
        hint: '↵',
        activeOn: () => pending || this.state.selectedIndex >= 0,
        handler: () => {
          if (this.isSearchPending()) this.scheduleMetaSearch(true)
          else this.openSelected()
        },
      }
    }

    const stream = this.selectedStream()
    const resolved = stream
      ? this.effectiveActions(stream)
      : { enter: null, shiftEnter: null as EnterAction | null }
    const action = isEnter ? resolved.enter : resolved.shiftEnter
    if (!action) return null

    const handler = () => {
      const s = this.selectedStream()
      if (s) this.executeStreamAction(action, s)
    }

    if (isEnter) {
      return {
        id: 'stremio-enter',
        key: 'Enter',
        label: t(enterActionLabelKey(action)),
        hint: '↵',
        activeOn: () => this.selectedStream() !== null,
        handler,
      }
    }

    return {
      id: 'stremio-shift-enter',
      key: 'Enter',
      modifiers: ['shift'],
      label: t(enterActionLabelKey(action)),
      hint: ['⇧', '↵'],
      activeOn: () => this.selectedStream() !== null,
      handler,
    }
  }

  private buildActions(): ShellAction[] {
    const t = this.t.t
    const menuSection = 'actions'
    const actions: ShellAction[] = [
      {
        id: 'stremio-back',
        key: 'Escape',
        label: t('actions.back'),
        breadcrumb: this.screenBreadcrumb(),
        hint: 'Esc',
        activeOn: () => this.state.view !== 'meta' || this.isMetaSearchActive(),
        handler: () => this.goBack(),
      },
      {
        id: 'stremio-favorite',
        key: 'f',
        modifiers: ['ctrl'],
        label: this.isSelectedFavorited() ? t('actions.unfavorite') : t('actions.favorite'),
        section: menuSection,
        showInMenu: true,
        activeOn: () => this.favoriteTarget() !== null,
        handler: () => this.toggleSelectedFavorite(),
      },
    ]

    if (this.hasBreadcrumb() || this.hasToolbar()) {
      actions.push(
        {
          id: 'stremio-chrome-up',
          key: 'ArrowUp',
          modifiers: ['ctrl'],
          label: t('actions.focusChromeUp'),
          section: menuSection,
          showInMenu: true,
          activeOn: () => this.state.chromeFocus !== 'breadcrumb',
          handler: () => this.moveChromeFocus('up'),
        },
        {
          id: 'stremio-chrome-down',
          key: 'ArrowDown',
          modifiers: ['ctrl'],
          label: t('actions.focusChromeDown'),
          section: menuSection,
          showInMenu: true,
          activeOn: () => this.state.chromeFocus !== 'content',
          handler: () => this.moveChromeFocus('down'),
        }
      )
    }

    if (this.state.chromeFocus === 'breadcrumb') {
      actions.push(
        ...createHorizontalBarKeyActions({
          id: 'stremio-breadcrumb-navigate',
          label: t('actions.navigateBreadcrumb'),
          getActiveIndex: () => this.state.breadcrumbFocusIndex,
          setActiveIndex: (index) => this.setBreadcrumbFocusIndex(index),
          getItemCount: () => this.breadcrumbNavigableCount(),
        })
      )
    } else if (this.state.chromeFocus === 'toolbar') {
      actions.push(
        ...createHorizontalBarKeyActions({
          id: 'stremio-toolbar-navigate',
          label: t('actions.navigateToolbar'),
          getActiveIndex: () => this.state.toolbarFocusIndex,
          setActiveIndex: (index) => this.setToolbarFocusIndex(index),
          getItemCount: () => this.toolbarItems().length,
        })
      )
    } else if (this.state.view === 'episodes' && this.episodeSeasons.length > 1) {
      actions.push(
        dualAxisKeyAction({
          id: 'stremio-episodes-navigate',
          label: t('actions.navigate'),
          activeOn: () => this.state.chromeFocus === 'content',
          up: () => {
            if (this.activeList().length === 0) return
            this.setSelectedIndex((prev) => (prev <= 0 ? -1 : prev - 1))
          },
          down: () => {
            const len = this.activeList().length
            if (len === 0) return
            this.setSelectedIndex((prev) => Math.min(prev + 1, len - 1))
          },
          left: () => this.cycleSeason(-1),
          right: () => this.cycleSeason(1),
        })
      )
    } else if (this.state.view !== 'meta') {
      actions.push(
        pairedKeyAction({
          id: 'stremio-navigate',
          label: t('actions.navigate'),
          activeOn: () => this.state.chromeFocus === 'content',
          negative: () => {
            if (this.activeList().length === 0) return
            this.setSelectedIndex((prev) => (prev <= 0 ? -1 : prev - 1))
          },
          positive: () => {
            const len = this.activeList().length
            if (len === 0) return
            this.setSelectedIndex((prev) => Math.min(prev + 1, len - 1))
          },
        })
      )
    }

    const enterAction = this.buildEnterAction('enter')
    const shiftEnterAction = this.buildEnterAction('shiftEnter')
    if (enterAction) actions.push(enterAction)
    if (shiftEnterAction) actions.push(shiftEnterAction)

    return actions
  }

  private bindKeyboard(): void {
    window.core?.shell?.registerShellActions(() => this.buildActions())
    this.cleanups.push(() => {
      window.core?.shell?.registerShellActions(null)
    })
  }
}
