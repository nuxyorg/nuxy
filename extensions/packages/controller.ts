import type { ExtensionManifest, ShellAction } from '@nuxyorg/core'
import { logCaughtError } from '@nuxyorg/core'
import {
  BaseExtensionController,
  completeToolAction,
  setToolSearchPlaceholder,
} from '@nuxyorg/extension-sdk'
import { pairedKeyAction } from '../ui-default/src/hooks/paired-key-action.ts'
import {
  OMNIBAR_INDEX,
  clampListFocus,
  listHasFocus,
  releaseListFocus,
  syncOmniBarFocus,
} from '../ui-default/src/hooks/list-focus.ts'
import manifestJson from './manifest.json'
import type {
  Facets,
  InfoField,
  InfoResult,
  InstalledPackage,
  InstalledResult,
  PackageGroup,
  PackageHelper,
  PackageRow,
  PackageSource,
  PackageTarget,
  SearchResult,
  UpdateInfo,
  UpdateKind,
  UpdatesResult,
} from './types.ts'
import { preferredSource } from './utils/parse.ts'
import { buildLocalRows, collectFacets, filterRemoteRows } from './utils/filter.ts'
import {
  SET_FILTERS,
  SORTS,
  applyToken,
  hasToken,
  isLocalQuery,
  parseQuery,
  removeToken,
  valueToken,
  type ParsedQuery,
} from './utils/query.ts'
import { EXT_ID, invoke } from './utils/ipc.ts'
import { waitForKeyRelease } from './utils/key-release.ts'
import { DetailPanel } from '../shared/detail-panel.ts'

const manifest = manifestJson as ExtensionManifest

export const SEARCH_DEBOUNCE_MS = 300
/** Details load after the selection rests this long, so fast scrolling stays cheap. */
export const DETAIL_DEBOUNCE_MS = 150
/** Shorter free text filters installed packages instead of searching the repositories. */
const MIN_REMOTE_QUERY_LENGTH = 2
/** Upper bound for waiting on the Delete keyup after a hold-to-remove. */
export const KEY_RELEASE_TIMEOUT_MS = 3000
/** How often the open tool checks (cheaply) whether packages changed, while focused. */
export const AUTO_SYNC_INTERVAL_MS = 60_000

export interface PackageDetail {
  loading: boolean
  fields: InfoField[]
  error: string | null
}

export interface PackagesState {
  /** The detail panel has keyboard focus: ↑↓ scroll it instead of the list. */
  detailFocused: boolean
  query: string
  /** Repository search results for `remoteText`. */
  results: PackageGroup[]
  remoteText: string
  helper: PackageHelper | null
  loading: boolean
  error: string | null
  /** Installed packages; null until loaded (or after a refresh). */
  installed: InstalledPackage[] | null
  installedLoading: boolean
  /** Available updates by name; null until `@updates` asks for them. */
  updates: Record<string, UpdateInfo> | null
  updatesLoading: boolean
  /** `-1`: the omnibar has focus and no row is selected (list focus rule). */
  selectedIndex: number
  /** Checked package names (multi-select). */
  checked: string[]
  /** Source picker for packages offered by several repos; `index` into `sources`. */
  picker: { index: number } | null
  /** Remote `-Si` details keyed by `repo/name`. */
  details: Record<string, PackageDetail>
  /**
   * Partial-upgrade warning shown before updating only some packages in `@updates`.
   * `index` 0 = "Update all" (the default), 1 = "Update only the selected ones".
   */
  updateWarning: { index: number } | null
}

/** Choices of the partial-upgrade warning, in display order (index 0 is the default). */
export const UPDATE_WARNING_CHOICES = ['all', 'selected'] as const

function detailKey(name: string, source: PackageSource): string {
  return `${source.repo}/${name}`
}

/** Install target for a row: installed packages reinstall from their repo (foreign: by name). */
function targetFor(row: PackageRow, source?: PackageSource | null): PackageTarget {
  if (row.local)
    return row.local.foreign ? { name: row.name } : { name: row.name, repo: row.local.repo }
  const chosen = source ?? preferredSource(row.sources)
  return chosen ? { name: row.name, repo: chosen.repo } : { name: row.name }
}

export class PackagesController extends BaseExtensionController<PackagesState> {
  readonly detailPanel = new DetailPanel({
    isFocused: () => this.state.detailFocused,
    setFocused: (detailFocused) => this.store.setState({ detailFocused }),
    refresh: () => window.core?.shell?.refreshShellActions(),
  })
  private searchTimer: ReturnType<typeof setTimeout> | null = null
  private detailTimer: ReturnType<typeof setTimeout> | null = null
  private generation = 0
  /** Last pacman local DB stamp; undefined until the first check. */
  private installedStamp: string | null | undefined = undefined
  private stampChecking = false
  /** Rows of checked packages, kept so a selection survives changing the query. */
  private checkedRows = new Map<string, PackageRow>()
  private rowsCache: { key: unknown[]; rows: PackageRow[] } | null = null
  private facetsCache: { installed: InstalledPackage[]; facets: Facets } | null = null

  constructor(onUpdate: () => void) {
    super(
      EXT_ID,
      {
        query: '',
        results: [],
        remoteText: '',
        helper: null,
        loading: false,
        error: null,
        installed: null,
        installedLoading: false,
        updates: null,
        updatesLoading: false,
        selectedIndex: OMNIBAR_INDEX,
        checked: [],
        picker: null,
        details: {},
        updateWarning: null,
        detailFocused: false,
      },
      onUpdate
    )
  }

  connect(): void {
    this.syncSearchPlaceholder()
    window.core?.shell?.registerShellActions(() => this.getKeyActions())
    this.cleanups.push(() => window.core?.shell?.registerShellActions(null))
    // Another row, query, picker or warning: the detail starts at the top, focus on the list.
    this.cleanups.push(
      this.detailPanel.follow(
        this.store,
        (s) => `${s.selectedIndex}|${s.query}|${s.picker !== null}|${s.updateWarning !== null}`
      )
    )
    this.sync()
    void this.checkInstalledStamp()
    this.bindAutoSync()
  }

  /**
   * Picks up installs / removals / updates done in the terminal (or elsewhere): on focus,
   * show and every minute while focused, compares the pacman DB stamp and reloads the
   * installed list in place only when it changed. Only while Packages is the open tool.
   */
  private bindAutoSync(): void {
    const onFocus = () => void this.checkInstalledStamp()
    window.addEventListener('focus', onFocus)
    const offShow = window.core?.window?.onShow?.(onFocus)
    const timer = setInterval(() => {
      if (typeof document.hasFocus === 'function' && !document.hasFocus()) return
      void this.checkInstalledStamp()
    }, AUTO_SYNC_INTERVAL_MS)
    this.cleanups.push(() => {
      window.removeEventListener('focus', onFocus)
      if (typeof offShow === 'function') offShow()
      clearInterval(timer)
    })
  }

  async checkInstalledStamp(): Promise<void> {
    if (this.stampChecking) return
    this.stampChecking = true
    try {
      const stamp = await invoke<string | null>('installedStamp')
      const prev = this.installedStamp
      this.installedStamp = stamp
      if (prev !== undefined && stamp !== null && stamp !== prev) {
        await this.reloadInstalledInPlace()
      } else if (this.state.installed === null) {
        // An action dropped the list (e.g. the terminal was cancelled): load it again.
        this.sync()
      }
    } catch (err) {
      logCaughtError(EXT_ID, err, 'installedStamp')
    } finally {
      this.stampChecking = false
    }
  }

  /** Like `loadInstalled`, but keeps the current list on screen until the new one arrives. */
  private async reloadInstalledInPlace(): Promise<void> {
    if (this.state.installedLoading) return
    const recheckUpdates = this.state.updates !== null || this.parsed.sets.includes('updates')
    try {
      const res = await invoke<InstalledResult>('installed')
      this.store.setState({ installed: res.packages, installedLoading: false })
    } catch (err) {
      logCaughtError(EXT_ID, err, 'installed')
      return
    }
    if (recheckUpdates && !this.state.updatesLoading) void this.loadUpdates()
    this.afterRowsChanged()
  }

  disconnect(): void {
    if (this.searchTimer) clearTimeout(this.searchTimer)
    if (this.detailTimer) clearTimeout(this.detailTimer)
    this.searchTimer = null
    this.detailTimer = null
    this.generation++
    this.cleanups.forEach((fn) => fn())
    this.cleanups = []
    this.detailPanel.destroy()
    this.t.destroy()
  }

  syncSearchPlaceholder(): void {
    setToolSearchPlaceholder(this.t.t, 'search.placeholder')
  }

  // ── Derived data ────────────────────────────────────────────────────────────

  get parsed(): ParsedQuery {
    return parseQuery(this.state.query)
  }

  get mode(): 'local' | 'remote' {
    const q = this.parsed
    return isLocalQuery(q) || q.text.length < MIN_REMOTE_QUERY_LENGTH ? 'local' : 'remote'
  }

  get rows(): PackageRow[] {
    const { query, installed, updates, results } = this.state
    const key = [query, installed, updates, results]
    if (this.rowsCache && key.every((k, i) => k === this.rowsCache!.key[i])) {
      return this.rowsCache.rows
    }
    const q = parseQuery(query)
    const rows =
      this.mode === 'local'
        ? buildLocalRows(installed ?? [], q, new Map(Object.entries(updates ?? {})))
        : filterRemoteRows(results, q)
    this.rowsCache = { key, rows }
    return rows
  }

  get facets(): Facets {
    const installed = this.state.installed ?? []
    if (this.facetsCache?.installed !== installed) {
      this.facetsCache = { installed, facets: collectFacets(installed) }
    }
    return this.facetsCache.facets
  }

  get selected(): PackageRow | null {
    return this.rows[this.state.selectedIndex] ?? null
  }

  /**
   * The row Enter acts on: the selected row, or, from the omnibar with a package
   * name typed, the first result (nothing is highlighted until Enter selects it).
   */
  get target(): PackageRow | null {
    if (this.selected) return this.selected
    return this.parsed.text.trim() ? (this.rows[0] ?? null) : null
  }

  get isLoading(): boolean {
    const s = this.state
    if (this.mode === 'remote') return s.loading
    return s.installedLoading || (this.parsed.sets.includes('updates') && s.updatesLoading)
  }

  /** The `@updates` view: Enter goes through the partial-upgrade warning. */
  get updatesView(): boolean {
    return this.mode === 'local' && this.parsed.sets.includes('updates')
  }

  /** Header text, e.g. "363 packages · 3 selected" or "12 updates". */
  get summary(): string {
    const t = this.t.t
    const count = this.rows.length
    const parts = [
      this.updatesView
        ? t('summary.updates', { count }, count)
        : t('summary.packages', { count }, count),
    ]
    if (this.state.checked.length) {
      parts.push(t('summary.selected', { count: this.state.checked.length }))
    }
    return parts.join(' · ')
  }

  isChecked(name: string): boolean {
    return this.state.checked.includes(name)
  }

  /** Source whose details are shown: the picker's highlight, else the preferred one. */
  get detailSource(): PackageSource | null {
    const row = this.selected
    if (!row) return null
    const { picker } = this.state
    if (picker) return row.sources[picker.index] ?? null
    return preferredSource(row.sources)
  }

  detailFor(row: PackageRow, source = this.detailSource): PackageDetail | null {
    if (row.local) return { loading: false, fields: row.local.fields, error: null }
    if (!source) return null
    return this.state.details[detailKey(row.name, source)] ?? null
  }

  // ── Query & loading ─────────────────────────────────────────────────────────

  setQuery(query: string): void {
    if (query === this.state.query) return
    this.store.setState({
      query,
      selectedIndex: releaseListFocus(this.state.selectedIndex),
      picker: null,
      updateWarning: null,
    })
    this.sync()
  }

  /** Loads whatever the current query needs: installed data, updates, or a repo search. */
  private sync(): void {
    if (this.searchTimer) clearTimeout(this.searchTimer)
    this.searchTimer = null
    const q = this.parsed
    if (this.mode === 'local') {
      this.generation++
      if (this.state.loading) this.store.setState({ loading: false })
      if (this.state.installed === null && !this.state.installedLoading) void this.loadInstalled()
      if (q.sets.includes('updates') && this.state.updates === null && !this.state.updatesLoading) {
        void this.loadUpdates()
      }
    } else if (q.text !== this.state.remoteText || this.state.error) {
      const generation = ++this.generation
      this.store.setState({ loading: true, error: null })
      this.searchTimer = setTimeout(() => void this.search(q.text, generation), SEARCH_DEBOUNCE_MS)
    }
    window.core?.shell?.refreshShellActions()
    this.scheduleDetail()
  }

  private async loadInstalled(): Promise<void> {
    this.store.setState({ installedLoading: true, error: null })
    try {
      const res = await invoke<InstalledResult>('installed')
      this.store.setState({ installed: res.packages, installedLoading: false })
    } catch (err) {
      this.store.setState({
        installed: [],
        installedLoading: false,
        error: err instanceof Error ? err.message : String(err),
      })
    }
    this.afterRowsChanged()
  }

  private async loadUpdates(): Promise<void> {
    this.store.setState({ updatesLoading: true })
    try {
      const res = await invoke<UpdatesResult>('updates')
      this.store.setState({ updates: res.updates, updatesLoading: false })
    } catch (err) {
      this.store.setState({ updates: {}, updatesLoading: false })
      window.UI?.toast?.(err instanceof Error ? err.message : String(err), { type: 'error' })
    }
    this.afterRowsChanged()
  }

  private async search(text: string, generation: number): Promise<void> {
    try {
      const res = await invoke<SearchResult>('search', { query: text })
      if (generation !== this.generation) return
      this.store.setState({
        results: res.packages,
        remoteText: text,
        helper: res.helper,
        loading: false,
        error: null,
        picker: null,
      })
    } catch (err) {
      if (generation !== this.generation) return
      this.store.setState({
        results: [],
        remoteText: text,
        loading: false,
        error: err instanceof Error ? err.message : String(err),
      })
    }
    this.afterRowsChanged()
  }

  private afterRowsChanged(): void {
    const { selectedIndex } = this.state
    const next = clampListFocus(selectedIndex, this.rows.length)
    if (next !== selectedIndex) this.store.setState({ selectedIndex: next })
    window.core?.shell?.refreshShellActions()
    this.scheduleDetail()
  }

  /** Reloads installed packages (and updates, if they were requested). */
  refresh(): void {
    const hadUpdates = this.state.updates !== null
    this.store.setState({
      installed: null,
      updates: null,
      details: {},
      remoteText: '',
      updateWarning: null,
    })
    this.sync()
    if (hadUpdates && this.state.updates === null && !this.state.updatesLoading) {
      void this.loadUpdates()
    }
  }

  // ── Selection & picker ──────────────────────────────────────────────────────

  setSelectedIndex(index: number | ((prev: number) => number)): void {
    const prev = this.state.selectedIndex
    const raw = typeof index === 'function' ? index(prev) : index
    const next = Math.min(Math.max(raw, OMNIBAR_INDEX), this.rows.length - 1)
    syncOmniBarFocus(prev, next)
    this.store.setState({
      selectedIndex: next,
      picker: next === prev ? this.state.picker : null,
      updateWarning: next === prev ? this.state.updateWarning : null,
    })
    window.core?.shell?.refreshShellActions()
    this.scheduleDetail()
  }

  private movePicker(delta: number): void {
    const row = this.selected
    const { picker } = this.state
    if (!row || !picker) return
    const index = Math.min(Math.max(picker.index + delta, 0), row.sources.length - 1)
    this.store.setState({ picker: { index } })
    window.core?.shell?.refreshShellActions()
    this.scheduleDetail()
  }

  openPicker(): void {
    const row = this.selected
    if (!row || row.sources.length < 2) return
    const preferred = preferredSource(row.sources)
    this.store.setState({ picker: { index: preferred ? row.sources.indexOf(preferred) : 0 } })
    window.core?.shell?.refreshShellActions()
  }

  closePicker(): void {
    if (!this.state.picker) return
    this.store.setState({ picker: null })
    window.core?.shell?.refreshShellActions()
    this.scheduleDetail()
  }

  private setChecked(rows: PackageRow[]): void {
    this.checkedRows = new Map(rows.map((r) => [r.name, r]))
    this.store.setState({ checked: rows.map((r) => r.name) })
    window.core?.shell?.refreshShellActions()
  }

  toggleChecked(row: PackageRow): void {
    const current = [...this.checkedRows.values()]
    this.setChecked(
      this.isChecked(row.name) ? current.filter((r) => r.name !== row.name) : [...current, row]
    )
  }

  /** Space: toggle the current row and move to the next one. */
  private toggleCurrent(): void {
    const row = this.selected
    if (!row) return
    this.toggleChecked(row)
    this.setSelectedIndex((i) => i + 1)
  }

  /** Ctrl+A: check every visible row; if all already are, uncheck them. */
  toggleAll(): void {
    const rows = this.rows
    const visible = new Set(rows.map((r) => r.name))
    const current = [...this.checkedRows.values()]
    const allChecked = rows.length > 0 && rows.every((r) => this.isChecked(r.name))
    this.setChecked(
      allChecked
        ? current.filter((r) => !visible.has(r.name))
        : [...current, ...rows.filter((r) => !this.isChecked(r.name))]
    )
  }

  clearChecked(): void {
    this.setChecked([])
  }

  // ── Details ─────────────────────────────────────────────────────────────────

  private scheduleDetail(): void {
    if (this.detailTimer) clearTimeout(this.detailTimer)
    this.detailTimer = setTimeout(() => {
      this.detailTimer = null
      void this.loadDetail()
    }, DETAIL_DEBOUNCE_MS)
  }

  private async loadDetail(): Promise<void> {
    const row = this.selected
    const source = this.detailSource
    if (!row || row.local || !source) return
    const key = detailKey(row.name, source)
    if (this.state.details[key]) return
    const setDetail = (detail: PackageDetail): void =>
      this.store.setState({ details: { ...this.state.details, [key]: detail } })

    setDetail({ loading: true, fields: [], error: null })
    try {
      const res = await invoke<InfoResult>('info', { name: row.name, repo: source.repo })
      setDetail({ loading: false, fields: res.fields, error: null })
    } catch (err) {
      setDetail({
        loading: false,
        fields: [],
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  // ── Install / remove ────────────────────────────────────────────────────────

  private async runInstall(targets: PackageTarget[]): Promise<void> {
    this.store.setState({ picker: null })
    try {
      await invoke('install', { targets })
      const t = this.t.t
      const message =
        targets.length === 1
          ? t('install.opening', { name: targets[0].name })
          : t('install.openingMany', { count: targets.length }, targets.length)
      window.UI?.toast?.(message, { type: 'success' })
      this.clearChecked()
      this.store.setState({ installed: null })
      completeToolAction(manifest)
    } catch (err) {
      logCaughtError(EXT_ID, err, 'install')
      window.UI?.toast?.(err instanceof Error ? err.message : String(err), { type: 'error' })
    }
  }

  // ── System update ───────────────────────────────────────────────────────────

  /** Opens a terminal running the system / firmware / Flatpak update. */
  async runUpdate(kind: UpdateKind): Promise<void> {
    this.store.setState({ updateWarning: null })
    try {
      await invoke('update', { kind })
      window.UI?.toast?.(this.t.t(`update.opening.${kind}`), { type: 'success' })
      this.clearChecked()
      this.store.setState({ installed: null, updates: null })
      completeToolAction(manifest)
    } catch (err) {
      logCaughtError(EXT_ID, err, 'update')
      window.UI?.toast?.(err instanceof Error ? err.message : String(err), { type: 'error' })
    }
  }

  /** "Update all": Ctrl+U in `@updates`, the warning's default choice and Ctrl+K. */
  updateAll(): Promise<void> {
    return this.runUpdate('system')
  }

  /** Rows a partial upgrade would touch: the checked ones, else the current row. */
  get partialTargets(): PackageRow[] {
    if (this.state.checked.length) {
      return [...this.checkedRows.values()].filter((r) => r.update)
    }
    const row = this.selected
    return row?.update ? [row] : []
  }

  /** Partial upgrades are unsupported on Arch: ask first, defaulting to "Update all". */
  openUpdateWarning(): void {
    if (this.partialTargets.length === 0) return
    this.store.setState({ updateWarning: { index: 0 }, picker: null })
    window.core?.shell?.refreshShellActions()
  }

  closeUpdateWarning(): void {
    if (!this.state.updateWarning) return
    this.store.setState({ updateWarning: null })
    window.core?.shell?.refreshShellActions()
  }

  private moveUpdateWarning(delta: number): void {
    const warning = this.state.updateWarning
    if (!warning) return
    const index = Math.min(Math.max(warning.index + delta, 0), UPDATE_WARNING_CHOICES.length - 1)
    this.store.setState({ updateWarning: { index } })
    window.core?.shell?.refreshShellActions()
  }

  private async updateSelected(): Promise<void> {
    const targets = this.partialTargets.map((r) => targetFor(r))
    this.store.setState({ updateWarning: null })
    if (!targets.length) return
    try {
      await invoke('updateSelected', { targets })
      window.UI?.toast?.(
        this.t.t('update.openingSelected', { count: targets.length }, targets.length),
        { type: 'success' }
      )
      this.clearChecked()
      this.store.setState({ installed: null, updates: null })
      completeToolAction(manifest)
    } catch (err) {
      logCaughtError(EXT_ID, err, 'updateSelected')
      window.UI?.toast?.(err instanceof Error ? err.message : String(err), { type: 'error' })
    }
  }

  /** Enter while the warning is open: run the highlighted choice. */
  async confirmUpdateWarning(): Promise<void> {
    const choice = UPDATE_WARNING_CHOICES[this.state.updateWarning?.index ?? 0]
    if (choice === 'selected') await this.updateSelected()
    else await this.updateAll()
  }

  /** Enter: install the checked packages, the picker's choice, or the current row. */
  async primaryAction(): Promise<void> {
    if (this.state.updateWarning) {
      await this.confirmUpdateWarning()
      return
    }
    if (this.updatesView && !this.state.picker && this.partialTargets.length) {
      this.openUpdateWarning()
      return
    }
    if (this.state.checked.length && !this.state.picker) {
      await this.runInstall([...this.checkedRows.values()].map((r) => targetFor(r)))
      return
    }
    // Enter from the omnibar takes the first result: select it (list focus), then act.
    if (!this.selected && this.target) this.setSelectedIndex(0)
    const row = this.selected
    if (!row) return
    const { picker } = this.state
    if (picker) {
      const source = row.sources[picker.index]
      if (source) await this.runInstall([targetFor(row, source)])
      return
    }
    if (!row.local && row.sources.length > 1) {
      this.openPicker()
      return
    }
    await this.runInstall([targetFor(row)])
  }

  /** Installed packages Delete would remove: the checked ones, else the current row. */
  get removeTargets(): string[] {
    if (this.state.checked.length) {
      return [...this.checkedRows.values()].filter((r) => r.installed).map((r) => r.name)
    }
    const row = this.selected
    return row?.installed ? [row.name] : []
  }

  async removeSelected(): Promise<void> {
    const names = this.removeTargets
    if (!names.length) return
    try {
      await invoke('remove', { names })
      window.UI?.toast?.(this.t.t('remove.opening', { count: names.length }, names.length), {
        type: 'success',
      })
      this.clearChecked()
      this.store.setState({ installed: null })
      completeToolAction(manifest)
    } catch (err) {
      logCaughtError(EXT_ID, err, 'remove')
      window.UI?.toast?.(err instanceof Error ? err.message : String(err), { type: 'error' })
    }
  }

  private primaryLabel(): string {
    const t = this.t.t
    const row = this.target
    const { picker, checked, updateWarning } = this.state
    if (updateWarning) {
      const count = this.partialTargets.length
      return UPDATE_WARNING_CHOICES[updateWarning.index] === 'selected'
        ? t('update.choice.selected', { count }, count)
        : t('update.choice.all')
    }
    if (this.updatesView && !picker && this.partialTargets.length) {
      const count = this.partialTargets.length
      return t('actions.updateSelected', { count }, count)
    }
    if (checked.length && !picker)
      return t('actions.installMany', { count: checked.length }, checked.length)
    if (row && picker) {
      return t('actions.installFrom', { repo: row.sources[picker.index]?.repo ?? '' })
    }
    if (row?.update) return t('actions.update')
    if (row && !row.local && row.sources.length > 1) return t('actions.chooseSource')
    return row?.installed ? t('actions.reinstall') : t('actions.install')
  }

  // ── Ctrl+K filter menu ──────────────────────────────────────────────────────

  private setOmniBar(value: string): void {
    window.core?.shell?.controlOmniBar?.({ type: 'set', value })
  }

  private tokenAction(id: string, label: string, token: string): ShellAction {
    const active = hasToken(this.state.query, token)
    return {
      id,
      label: `${label} · ${token}`,
      checked: active,
      showInMenu: true,
      handler: () => this.setOmniBar(applyToken(this.state.query, token)),
    }
  }

  private updateMenu(): ShellAction[] {
    const t = this.t.t
    return (['system', 'firmware', 'flatpak'] as const).map((kind) => ({
      id: `packages-update-${kind}`,
      label: t(`menu.update.${kind}`),
      section: 'actions',
      showInMenu: true,
      handler: () => this.runUpdate(kind),
    }))
  }

  private filterMenu(): ShellAction[] {
    const t = this.t.t
    const facets = this.facets
    const facetMenu = (
      key: 'category' | 'group' | 'repo',
      values: Facets['categories']
    ): ShellAction | null =>
      values.length
        ? {
            id: `packages-${key}`,
            label: t(`menu.${key}`),
            section: 'filters',
            showInMenu: true,
            children: values.map((f) =>
              this.tokenAction(
                `packages-${key}-${f.value}`,
                `${f.value} (${f.count})`,
                valueToken(key, f.value)
              )
            ),
          }
        : null

    const menus: Array<ShellAction | null> = [
      {
        id: 'packages-show',
        label: t('menu.show'),
        section: 'filters',
        showInMenu: true,
        children: SET_FILTERS.map((set) =>
          this.tokenAction(`packages-filter-${set}`, t(`menu.sets.${set}`), `@${set}`)
        ),
      },
      facetMenu('category', facets.categories),
      facetMenu('group', facets.groups),
      facetMenu('repo', facets.repos),
      {
        id: 'packages-sort',
        label: t('menu.sort'),
        section: 'filters',
        showInMenu: true,
        children: SORTS.map((sort) =>
          this.tokenAction(`packages-sort-${sort}`, t(`menu.sorts.${sort}`), `@sort:${sort}`)
        ),
      },
      {
        id: 'packages-clear-filters',
        label: t('menu.clear'),
        section: 'filters',
        showInMenu: true,
        handler: () => this.setOmniBar(removeToken(this.state.query, 'all')),
      },
    ]
    return menus.filter((m): m is ShellAction => m !== null)
  }

  getKeyActions(): ShellAction[] {
    const t = this.t.t
    const count = this.rows.length
    const { picker, checked, updateWarning } = this.state
    const listFocused = listHasFocus(this.state.selectedIndex)
    const warning = updateWarning !== null
    // The source picker and the update warning both take over ↑↓ / Enter / Esc.
    const picking = picker !== null || warning
    const pickerCount = warning
      ? UPDATE_WARNING_CHOICES.length
      : (this.selected?.sources.length ?? 0)
    const removeCount = this.removeTargets.length
    const move = (delta: number): void => {
      if (warning) this.moveUpdateWarning(delta)
      else if (picker) this.movePicker(delta)
      else this.setSelectedIndex((p) => p + delta)
    }

    return [
      pairedKeyAction({
        id: 'packages-navigate',
        label: t('actions.navigate'),
        allowRepeat: true,
        // ↓ from the omnibar moves focus into the list (Space / Delete), ↑ on top leaves it.
        activeOn: () => (picking ? pickerCount > 1 : count > 0 && !this.state.detailFocused),
        negative: () => move(-1),
        positive: () => move(1),
      }),
      // Before packages-escape: while the detail has focus, Esc returns to the list.
      ...this.detailPanel.actions(
        'packages-detail',
        {
          scroll: t('actions.scrollDetail'),
          focus: t('actions.focusDetail'),
          back: t('actions.focusList'),
          breadcrumb: [this.selected?.name ?? ''],
        },
        // Enter already installs / removes: only → enters the panel.
        {
          focusable: true,
          enabled: () => !picking && this.selected !== null,
          enterFocuses: false,
        }
      ),
      {
        id: 'packages-primary',
        key: 'Enter',
        label: this.primaryLabel(),
        hint: '↵',
        activeOn: () => warning || this.target !== null || checked.length > 0,
        handler: () => this.primaryAction(),
      },
      {
        id: 'packages-toggle',
        key: ' ',
        label: t('actions.toggle'),
        hint: 'Space',
        activeOn: () => listFocused && !picking && this.selected !== null,
        handler: () => this.toggleCurrent(),
      },
      {
        id: 'packages-select-all',
        key: 'a',
        modifiers: ['ctrl'],
        label: t('actions.selectAll'),
        section: 'actions',
        showInMenu: count > 0,
        // In the omnibar Ctrl+A selects its text; the palette works from anywhere.
        activeOn: () => listFocused && !picking && count > 0,
        menuActiveOn: () => !picking && count > 0,
        handler: () => this.toggleAll(),
      },
      {
        id: 'packages-remove',
        key: 'Delete',
        label: checked.length
          ? t('actions.removeMany', { count: removeCount }, removeCount)
          : t('actions.remove'),
        hint: 'Del',
        trigger: 'hold',
        section: 'actions',
        showInMenu: removeCount > 0,
        activeOn: () => listFocused && !picking && this.removeTargets.length > 0,
        menuActiveOn: () => !picking && this.removeTargets.length > 0,
        // Open the terminal only after Delete is released: a still-held key keeps
        // auto-repeating into the new window, i.e. into sudo's password prompt.
        handler: () => {
          void waitForKeyRelease('Delete', KEY_RELEASE_TIMEOUT_MS).then(() => this.removeSelected())
        },
      },
      {
        id: 'packages-update-all',
        key: 'u',
        modifiers: ['ctrl'],
        label: t('actions.updateAll'),
        hint: ['⌃', 'U'],
        activeOn: () => this.updatesView && !picking,
        handler: () => void this.updateAll(),
      },
      {
        id: 'packages-escape',
        key: 'Escape',
        label: picking ? t('actions.cancel') : t('actions.clearSelection'),
        breadcrumb: [
          this.state.updateWarning
            ? t('update.warning.crumb')
            : this.state.picker
              ? t('detail.sources')
              : t('summary.selected', { count: this.state.checked.length }),
        ],
        hint: 'Esc',
        activeOn: () => picking || this.state.checked.length > 0,
        handler: () => {
          if (this.state.updateWarning) this.closeUpdateWarning()
          else if (this.state.picker) this.closePicker()
          else this.clearChecked()
        },
      },
      {
        id: 'packages-refresh',
        key: 'r',
        modifiers: ['ctrl'],
        label: t('actions.refresh'),
        section: 'actions',
        showInMenu: true,
        handler: () => this.refresh(),
      },
      ...this.updateMenu(),
      ...this.filterMenu(),
    ]
  }
}
