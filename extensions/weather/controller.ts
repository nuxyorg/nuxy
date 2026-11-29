import type { ShellAction } from '@nuxyorg/core'
import { applyToken, hasToken, logCaughtError, removeToken, waitForKeyRelease } from '@nuxyorg/core'
import { BaseExtensionController, setToolSearchPlaceholder } from '@nuxyorg/extension-sdk'
import { pairedKeyAction } from '../ui-default/src/hooks/paired-key-action.ts'
import {
  OMNIBAR_INDEX,
  clampListFocus,
  listHasFocus,
  listNavKeyAction,
  releaseListFocus,
  syncOmniBarFocus,
} from '../ui-default/src/hooks/list-focus.ts'
import type {
  ForecastResult,
  SearchResult,
  StateResult,
  TempUnit,
  WeatherLocation,
} from './types.ts'
import { CACHE_TTL_MS, cacheKey } from './utils/cache.ts'
import { matchesLocation } from './utils/format.ts'
import { EXT_ID, invoke } from './utils/ipc.ts'
import {
  FOCUS_FLAGS,
  TOOL_TOKEN_SPEC,
  UNIT_VALUES,
  parseToolQuery,
  tokensOnly,
  type ToolQuery,
} from './utils/query.ts'
import {
  canScrollOverflow,
  detailScrollStep,
  smoothScrollDetailBy,
  stopDetailScroll,
  type DetailScrollMode,
} from '../shared/detail-scroll.ts'

export const SEARCH_DEBOUNCE_MS = 300
export const DETAIL_DEBOUNCE_MS = 150
/** Forecasts are re-checked on this tick while the tool is open (the backend cache decides). */
export const TICK_MS = CACHE_TTL_MS
export const KEY_RELEASE_TIMEOUT_MS = 3000
const MIN_SEARCH_LENGTH = 2

export interface ForecastSlot {
  loading: boolean
  result: ForecastResult | null
  error: string | null
}

export interface WeatherRow {
  kind: 'saved' | 'result'
  loc: WeatherLocation
}

export interface WeatherState {
  query: string
  locations: WeatherLocation[]
  units: TempUnit
  synced: boolean
  loading: boolean
  error: string | null
  search: { text: string; results: WeatherLocation[]; loading: boolean; error: string | null }
  /** Forecasts by `cacheKey`. */
  forecasts: Record<string, ForecastSlot>
  /** `-1`: the omnibar has focus and no row is selected (list focus rule). */
  selectedIndex: number
  /**
   * Right panel has keyboard focus: ↑↓ scroll the forecast instead of changing
   * the city. ← or Esc returns to the list.
   */
  detailFocused: boolean
  /** Checked saved-location ids (multi-select). */
  checked: string[]
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export class WeatherController extends BaseExtensionController<WeatherState> {
  private searchTimer: ReturnType<typeof setTimeout> | null = null
  private detailTimer: ReturnType<typeof setTimeout> | null = null
  private tick: ReturnType<typeof setInterval> | null = null
  private searchGeneration = 0
  private forecastGeneration: Record<string, number> = {}
  private connected = false
  /** Right-slot element (`overflow-y` from `<nuxy-two-panel>`). */
  private detailEl: HTMLElement | null = null

  constructor(onUpdate: () => void) {
    super(
      EXT_ID,
      {
        query: '',
        locations: [],
        units: 'c',
        synced: false,
        loading: true,
        error: null,
        search: { text: '', results: [], loading: false, error: null },
        forecasts: {},
        selectedIndex: OMNIBAR_INDEX,
        detailFocused: false,
        checked: [],
      },
      onUpdate
    )
  }

  /** Lit `ref` on the right slot — the panel that actually scrolls. */
  setDetailEl(el: HTMLElement | null): void {
    if (this.detailEl === el) return
    this.detailEl = el
    window.core?.shell?.refreshShellActions()
  }

  connect(): void {
    this.connected = true
    this.syncSearchPlaceholder()
    window.core?.shell?.registerShellActions(() => this.getKeyActions())
    this.cleanups.push(() => window.core?.shell?.registerShellActions(null))
    this.tick = setInterval(() => this.reloadForecasts(false), TICK_MS)
    void this.loadState()
  }

  disconnect(): void {
    this.connected = false
    if (this.searchTimer) clearTimeout(this.searchTimer)
    if (this.detailTimer) clearTimeout(this.detailTimer)
    if (this.tick) clearInterval(this.tick)
    this.searchTimer = this.detailTimer = this.tick = null
    this.searchGeneration++
    stopDetailScroll()
    this.detailEl = null
    this.cleanups.forEach((fn) => fn())
    this.cleanups = []
    this.t.destroy()
  }

  syncSearchPlaceholder(): void {
    setToolSearchPlaceholder(this.t.t, 'search.placeholder')
  }

  // ── Derived ─────────────────────────────────────────────────────────────────

  get parsed(): ToolQuery {
    return parseToolQuery(this.state.query)
  }

  /** Display unit: `@units:` token, else the resolved setting. */
  get units(): TempUnit {
    return this.parsed.units ?? this.state.units
  }

  get rows(): WeatherRow[] {
    const { text } = this.parsed
    const { locations, search } = this.state
    const saved = locations.filter((loc) => matchesLocation(loc, text))
    const rows: WeatherRow[] = saved.map((loc) => ({ kind: 'saved', loc }))
    if (text.length >= MIN_SEARCH_LENGTH && search.text === text) {
      const savedKeys = new Set(locations.map((l) => cacheKey(l.lat, l.lon)))
      for (const loc of search.results) {
        if (!savedKeys.has(cacheKey(loc.lat, loc.lon))) rows.push({ kind: 'result', loc })
      }
    }
    return rows
  }

  get selected(): WeatherRow | null {
    return this.rows[this.state.selectedIndex] ?? null
  }

  /**
   * The row Enter acts on: the selected row, or, from the omnibar with text typed,
   * the first result (no row is highlighted then; the footer names the action).
   */
  get target(): WeatherRow | null {
    if (this.selected) return this.selected
    return this.parsed.text.trim() ? (this.rows[0] ?? null) : null
  }

  get savedCount(): number {
    return this.rows.filter((r) => r.kind === 'saved').length
  }

  get searching(): boolean {
    const { text } = this.parsed
    return (
      text.length >= MIN_SEARCH_LENGTH &&
      (this.state.search.loading || this.state.search.text !== text)
    )
  }

  forecastFor(loc: WeatherLocation): ForecastSlot | null {
    return this.state.forecasts[cacheKey(loc.lat, loc.lon)] ?? null
  }

  isDefault(loc: WeatherLocation): boolean {
    return this.state.locations[0]?.id === loc.id
  }

  isChecked(id: string): boolean {
    return this.state.checked.includes(id)
  }

  /** Header text, e.g. "3 locations · 1 selected". */
  get summary(): string {
    const t = this.t.t
    const count = this.state.locations.length
    const parts = [t('summary.locations', { count }, count)]
    if (this.state.checked.length)
      parts.push(t('summary.selected', { count: this.state.checked.length }))
    return parts.join(' · ')
  }

  // ── Loading ─────────────────────────────────────────────────────────────────

  private applyState(res: StateResult): void {
    const ids = new Set(res.locations.map((l) => l.id))
    this.store.setState({
      locations: res.locations,
      units: res.units,
      synced: res.synced,
      loading: false,
      error: null,
      checked: this.state.checked.filter((id) => ids.has(id)),
    })
  }

  async loadState(): Promise<void> {
    try {
      this.applyState(await invoke<StateResult>('state'))
    } catch (err) {
      this.store.setState({ loading: false, error: errorText(err) })
    }
    this.afterRowsChanged()
    this.reloadForecasts(false)
  }

  async loadForecast(loc: WeatherLocation, force = false): Promise<void> {
    const key = cacheKey(loc.lat, loc.lon)
    const generation = (this.forecastGeneration[key] ?? 0) + 1
    this.forecastGeneration[key] = generation
    const prev = this.state.forecasts[key]
    const set = (slot: ForecastSlot): void =>
      this.store.setState({ forecasts: { ...this.state.forecasts, [key]: slot } })
    // Stale data stays on screen while refreshing.
    set({ loading: true, result: prev?.result ?? null, error: null })
    try {
      const result = await invoke<ForecastResult>('forecast', {
        location: { lat: loc.lat, lon: loc.lon },
        force,
      })
      if (this.forecastGeneration[key] !== generation) return
      set({ loading: false, result, error: null })
    } catch (err) {
      if (this.forecastGeneration[key] !== generation) return
      set({ loading: false, result: prev?.result ?? null, error: errorText(err) })
    }
  }

  /** Saved locations (for the list temperatures) plus the selected search result. */
  reloadForecasts(force: boolean): void {
    if (!this.connected) return
    const targets = new Map<string, WeatherLocation>()
    for (const loc of this.state.locations) targets.set(cacheKey(loc.lat, loc.lon), loc)
    const sel = this.selected?.loc
    if (sel) targets.set(cacheKey(sel.lat, sel.lon), sel)
    for (const loc of targets.values()) void this.loadForecast(loc, force)
  }

  refresh(): void {
    this.reloadForecasts(true)
  }

  // ── Query & search ──────────────────────────────────────────────────────────

  setQuery(query: string): void {
    if (query === this.state.query) return
    const prevText = this.parsed.text
    this.store.setState({
      query,
      selectedIndex: releaseListFocus(this.state.selectedIndex),
      detailFocused: false,
    })
    const { text } = this.parsed
    if (text !== prevText) this.scheduleSearch(text)
    this.afterRowsChanged()
  }

  private scheduleSearch(text: string): void {
    if (this.searchTimer) clearTimeout(this.searchTimer)
    this.searchTimer = null
    const generation = ++this.searchGeneration
    if (text.length < MIN_SEARCH_LENGTH) {
      this.store.setState({ search: { text: '', results: [], loading: false, error: null } })
      return
    }
    this.store.setState({ search: { ...this.state.search, loading: true, error: null } })
    this.searchTimer = setTimeout(() => void this.search(text, generation), SEARCH_DEBOUNCE_MS)
  }

  private async search(text: string, generation: number): Promise<void> {
    try {
      const res = await invoke<SearchResult>('search', { query: text })
      if (generation !== this.searchGeneration) return
      this.store.setState({ search: { text, results: res.results, loading: false, error: null } })
    } catch (err) {
      if (generation !== this.searchGeneration) return
      this.store.setState({ search: { text, results: [], loading: false, error: errorText(err) } })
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

  private scheduleDetail(): void {
    if (this.detailTimer) clearTimeout(this.detailTimer)
    this.detailTimer = setTimeout(() => {
      this.detailTimer = null
      const loc = this.selected?.loc
      if (loc && !this.forecastFor(loc)) void this.loadForecast(loc)
    }, DETAIL_DEBOUNCE_MS)
  }

  // ── Selection ───────────────────────────────────────────────────────────────

  setSelectedIndex(index: number | ((prev: number) => number)): void {
    const prev = this.state.selectedIndex
    const raw = typeof index === 'function' ? index(prev) : index
    const next = Math.min(Math.max(raw, OMNIBAR_INDEX), this.rows.length - 1)
    syncOmniBarFocus(prev, next)
    this.focusRow(next)
  }

  /** Select `next` (the omnibar handoff already happened). */
  private focusRow(next: number): void {
    const changed = next !== this.state.selectedIndex
    this.store.setState({ selectedIndex: next, detailFocused: false })
    if (changed) {
      stopDetailScroll()
      if (this.detailEl) this.detailEl.scrollTop = 0
    }
    window.core?.shell?.refreshShellActions()
    this.scheduleDetail()
  }

  focusDetail(): void {
    if (!this.selected) return
    this.store.setState({ detailFocused: true })
    window.core?.shell?.refreshShellActions()
  }

  blurDetail(): void {
    if (!this.state.detailFocused) return
    this.store.setState({ detailFocused: false })
    window.core?.shell?.refreshShellActions()
  }

  /** True when the right panel has vertical overflow. */
  canScrollDetail(): boolean {
    return !!this.detailEl && canScrollOverflow(this.detailEl)
  }

  scrollDetail(direction: -1 | 1, mode: DetailScrollMode = 'line'): void {
    const el = this.detailEl
    if (!el || !canScrollOverflow(el)) return
    // One rAF chase: key-repeat extends the target instead of stacking CSS smooth scrolls.
    smoothScrollDetailBy(el, direction * detailScrollStep(el.clientHeight, mode))
  }

  private selectLocation(id: string): void {
    const idx = this.rows.findIndex((r) => r.kind === 'saved' && r.loc.id === id)
    if (idx < 0) return
    syncOmniBarFocus(this.state.selectedIndex, idx)
    this.store.setState({ selectedIndex: idx })
  }

  private setChecked(ids: string[]): void {
    this.store.setState({ checked: ids })
    window.core?.shell?.refreshShellActions()
  }

  toggleChecked(id: string): void {
    this.setChecked(
      this.isChecked(id) ? this.state.checked.filter((c) => c !== id) : [...this.state.checked, id]
    )
  }

  private toggleCurrent(): void {
    const row = this.selected
    if (row?.kind !== 'saved') return
    this.toggleChecked(row.loc.id)
    this.setSelectedIndex((i) => i + 1)
  }

  /** Ctrl+A: check every visible saved location; if all already are, uncheck them. */
  toggleAll(): void {
    const visible = this.rows.filter((r) => r.kind === 'saved').map((r) => r.loc.id)
    const all = visible.length > 0 && visible.every((id) => this.isChecked(id))
    this.setChecked(
      all
        ? this.state.checked.filter((id) => !visible.includes(id))
        : [...this.state.checked, ...visible.filter((id) => !this.isChecked(id))]
    )
  }

  clearChecked(): void {
    this.setChecked([])
  }

  // ── Mutations ───────────────────────────────────────────────────────────────

  private async mutate(channel: string, payload: unknown): Promise<boolean> {
    try {
      this.applyState(await invoke<StateResult>(channel, payload))
      this.afterRowsChanged()
      return true
    } catch (err) {
      logCaughtError(EXT_ID, err, channel)
      window.UI?.toast?.(this.t.t('error.action', { error: errorText(err) }), { type: 'error' })
      return false
    }
  }

  /** Enter: add a search result, or make a saved location the default. */
  async primaryAction(): Promise<void> {
    const row = this.target
    if (!row) return
    const t = this.t.t
    if (row.kind === 'result') {
      if (!(await this.mutate('add', { location: row.loc }))) return
      window.UI?.toast?.(t('toast.added', { name: row.loc.name }), { type: 'success' })
      // Back to the saved list (tokens kept), with the new city selected.
      const next = tokensOnly(this.state.query)
      window.core?.shell?.controlOmniBar?.({ type: 'set', value: next })
      this.setQuery(next)
      this.selectLocation(row.loc.id)
      void this.loadForecast(row.loc)
      return
    }
    if (this.isDefault(row.loc)) return
    if (!(await this.mutate('setDefault', { id: row.loc.id }))) return
    this.selectLocation(row.loc.id)
    window.UI?.toast?.(t('toast.defaultSet', { name: row.loc.name }), { type: 'success' })
  }

  get removeTargets(): string[] {
    if (this.state.checked.length) return [...this.state.checked]
    const row = this.selected
    return row?.kind === 'saved' ? [row.loc.id] : []
  }

  async removeSelected(): Promise<void> {
    const ids = this.removeTargets
    if (!ids.length) return
    if (!(await this.mutate('remove', { ids }))) return
    this.clearChecked()
    window.UI?.toast?.(this.t.t('toast.removed', { count: ids.length }, ids.length), {
      type: 'success',
    })
  }

  async move(delta: 1 | -1): Promise<void> {
    const row = this.selected
    if (row?.kind !== 'saved' || !this.canMove(delta)) return
    if (await this.mutate('move', { id: row.loc.id, delta })) this.selectLocation(row.loc.id)
  }

  /** Open the selected location on OpenStreetMap. */
  async openMap(): Promise<void> {
    const row = this.selected
    if (!row) return
    try {
      await invoke('openMap', { location: { lat: row.loc.lat, lon: row.loc.lon } })
    } catch (err) {
      logCaughtError(EXT_ID, err, 'openMap')
      window.UI?.toast?.(this.t.t('error.action', { error: errorText(err) }), { type: 'error' })
    }
  }

  /** Click a search result: select it, then add it. */
  async activateRow(index: number): Promise<void> {
    this.setSelectedIndex(index)
    if (this.rows[index]?.kind === 'result') await this.primaryAction()
  }

  private canMove(delta: 1 | -1): boolean {
    const row = this.selected
    if (row?.kind !== 'saved') return false
    const idx = this.state.locations.findIndex((l) => l.id === row.loc.id)
    const to = idx + delta
    return idx >= 0 && to >= 0 && to < this.state.locations.length
  }

  // ── Ctrl+K & keys ───────────────────────────────────────────────────────────

  private setOmniBar(value: string): void {
    window.core?.shell?.controlOmniBar?.({ type: 'set', value })
  }

  private tokenAction(id: string, label: string, token: string): ShellAction {
    const active = hasToken(this.state.query, token, TOOL_TOKEN_SPEC)
    return {
      id,
      label: `${label} · ${token}`,
      checked: active,
      showInMenu: true,
      handler: () => this.setOmniBar(applyToken(this.state.query, token, TOOL_TOKEN_SPEC)),
    }
  }

  private filterMenu(): ShellAction[] {
    const t = this.t.t
    return [
      {
        id: 'weather-show',
        label: t('menu.show'),
        section: 'filters',
        showInMenu: true,
        children: FOCUS_FLAGS.map((f) => {
          // The two focus flags are exclusive: choosing one replaces the other.
          const other = FOCUS_FLAGS.find((o) => o !== f)!
          const base = this.tokenAction(`weather-focus-${f}`, t(`menu.focus.${f}`), `@${f}`)
          return {
            ...base,
            handler: () =>
              this.setOmniBar(
                applyToken(
                  removeToken(this.state.query, other, TOOL_TOKEN_SPEC),
                  `@${f}`,
                  TOOL_TOKEN_SPEC
                )
              ),
          }
        }),
      },
      {
        id: 'weather-units',
        label: t('menu.units'),
        section: 'filters',
        showInMenu: true,
        children: UNIT_VALUES.map((u) =>
          this.tokenAction(`weather-units-${u}`, t(`menu.unit.${u}`), `@units:${u}`)
        ),
      },
      {
        id: 'weather-clear-filters',
        label: t('menu.clear'),
        section: 'filters',
        showInMenu: true,
        handler: () => this.setOmniBar(removeToken(this.state.query, 'all', TOOL_TOKEN_SPEC)),
      },
    ]
  }

  private primaryLabel(): string {
    const t = this.t.t
    const row = this.target
    if (row?.kind === 'result') return t('actions.add')
    return row && this.isDefault(row.loc) ? t('actions.isDefault') : t('actions.setDefault')
  }

  getKeyActions(): ShellAction[] {
    const t = this.t.t
    const count = this.rows.length
    const { checked, detailFocused } = this.state
    const listFocused = listHasFocus(this.state.selectedIndex)
    const removeCount = this.removeTargets.length
    const onSaved = () => this.selected?.kind === 'saved'
    const hasSelection = () => this.selected !== null
    return [
      listNavKeyAction({
        id: 'weather-navigate',
        label: t('actions.navigate'),
        activeOn: () => count > 0 && !detailFocused,
        getIndex: () => this.state.selectedIndex,
        setIndex: (i) => this.focusRow(i),
        getCount: () => this.rows.length,
      }),
      pairedKeyAction({
        id: 'weather-scroll-line',
        label: t('actions.scrollDetail'),
        allowRepeat: true,
        activeOn: () => detailFocused && this.canScrollDetail(),
        negative: () => this.scrollDetail(-1, 'line'),
        positive: () => this.scrollDetail(1, 'line'),
      }),
      {
        id: 'weather-scroll-up',
        key: 'PageUp',
        label: t('actions.scrollPage'),
        hint: ['PgUp', 'PgDn'],
        allowRepeat: true,
        activeOn: () => this.canScrollDetail(),
        handler: () => this.scrollDetail(-1, 'page'),
      },
      {
        id: 'weather-scroll-down',
        key: 'PageDown',
        label: '',
        allowRepeat: true,
        activeOn: () => this.canScrollDetail(),
        handler: () => this.scrollDetail(1, 'page'),
      },
      {
        id: 'weather-focus-detail',
        key: 'ArrowRight',
        label: t('actions.focusDetail'),
        hint: '→',
        activeOn: () => hasSelection() && !detailFocused,
        handler: () => this.focusDetail(),
      },
      {
        id: 'weather-blur-detail',
        key: 'ArrowLeft',
        label: t('actions.focusList'),
        hint: '←',
        activeOn: () => detailFocused,
        handler: () => this.blurDetail(),
      },
      pairedKeyAction({
        id: 'weather-reorder',
        label: t('actions.reorder'),
        modifiers: ['ctrl'],
        activeOn: () => !detailFocused && onSaved() && (this.canMove(-1) || this.canMove(1)),
        negative: () => void this.move(-1),
        positive: () => void this.move(1),
      }),
      {
        id: 'weather-primary',
        key: 'Enter',
        label: this.primaryLabel(),
        hint: '↵',
        activeOn: () => this.target !== null && !detailFocused,
        handler: () => this.primaryAction(),
      },
      {
        id: 'weather-toggle',
        key: ' ',
        label: t('actions.toggle'),
        hint: 'Space',
        activeOn: () => listFocused && onSaved(),
        handler: () => this.toggleCurrent(),
      },
      {
        id: 'weather-select-all',
        key: 'a',
        modifiers: ['ctrl'],
        label: t('actions.selectAll'),
        section: 'actions',
        showInMenu: this.savedCount > 0,
        activeOn: () => listFocused && this.savedCount > 0,
        // Ctrl+K acts on the visibly selected row; only the key needs list focus.
        menuActiveOn: () => this.savedCount > 0,
        handler: () => this.toggleAll(),
      },
      {
        id: 'weather-remove',
        key: 'Delete',
        label: checked.length
          ? t('actions.removeMany', { count: removeCount }, removeCount)
          : t('actions.remove'),
        hint: 'Del',
        trigger: 'hold',
        section: 'actions',
        showInMenu: removeCount > 0,
        activeOn: () => listFocused && this.removeTargets.length > 0,
        menuActiveOn: () => this.removeTargets.length > 0,
        // Act on keyup, so a still-held Delete does not repeat into the next view.
        handler: () => {
          void waitForKeyRelease('Delete', KEY_RELEASE_TIMEOUT_MS).then(() => this.removeSelected())
        },
      },
      {
        id: 'weather-escape',
        key: 'Escape',
        label: detailFocused ? t('actions.focusList') : t('actions.clearSelection'),
        breadcrumb: detailFocused
          ? [this.selected?.loc.name ?? '']
          : [t('summary.selected', { count: this.state.checked.length })],
        hint: 'Esc',
        activeOn: () => detailFocused || this.state.checked.length > 0,
        handler: () => {
          if (this.state.detailFocused) this.blurDetail()
          else this.clearChecked()
        },
      },
      {
        id: 'weather-move-up',
        label: t('actions.moveUp'),
        section: 'actions',
        showInMenu: this.canMove(-1),
        handler: () => void this.move(-1),
      },
      {
        id: 'weather-move-down',
        label: t('actions.moveDown'),
        section: 'actions',
        showInMenu: this.canMove(1),
        handler: () => void this.move(1),
      },
      {
        id: 'weather-refresh',
        key: 'r',
        modifiers: ['ctrl'],
        label: t('actions.refresh'),
        section: 'actions',
        showInMenu: true,
        handler: () => this.refresh(),
      },
      {
        id: 'weather-map',
        label: t('actions.map'),
        section: 'actions',
        showInMenu: this.selected !== null,
        activeOn: () => this.selected !== null,
        handler: () => void this.openMap(),
      },
      ...this.filterMenu(),
    ]
  }
}
