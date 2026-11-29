// cspell:words gweather Gweather GWEATHER İstanbul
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
import type { City, ListResult, SavedCity, SearchResult, SortKey, WorkClass } from './types.ts'
import { CityIndex, builtinCities, fold } from './utils/cities.ts'
import { EXT_ID, invoke } from './utils/ipc.ts'
import { formatDiff, placeLabel, plannerCopyText, workClass } from './utils/planner.ts'
import { SORTS, parseToolQuery, type ToolQuery } from './utils/query.ts'
import { GWEATHER_PACKAGES } from './utils/gweather.ts'
import { calendarDayDiff, formatTime, isDaytime, offsetMinutes, zoneCityName } from './utils/tz.ts'
import { DetailPanel } from '../shared/detail-panel.ts'

export const TICK_MS = 1000
export const SEARCH_DEBOUNCE_MS = 250
/** Upper bound for waiting on the Delete keyup after a hold-to-remove. */
export const KEY_RELEASE_TIMEOUT_MS = 3000

export interface Row {
  kind: 'local' | 'saved' | 'add'
  id: string
  name: string
  tz: string
  country?: string
  city?: City
}

export interface WorldClockState {
  /** The detail panel has keyboard focus: ↑↓ scroll it instead of the list. */
  detailFocused: boolean
  query: string
  data: ListResult | null
  loading: boolean
  error: string | null
  now: number
  /** `-1`: the omnibar has focus and no row is selected (list focus rule). */
  selectedIndex: number
  checked: string[]
  /** "Add city" search results for `searchText`. */
  searchText: string
  searchResults: City[]
  searching: boolean
}

export interface RowView {
  time: string
  /** Planner slot class (only while a time is typed). */
  work: WorkClass | null
  day: number
  diff: string
  daytime: boolean
}

export class WorldClockController extends BaseExtensionController<WorldClockState> {
  readonly detailPanel = new DetailPanel({
    isFocused: () => this.state.detailFocused,
    setFocused: (detailFocused) => this.store.setState({ detailFocused }),
    refresh: () => window.core?.shell?.refreshShellActions(),
  })
  private tickTimer: ReturnType<typeof setInterval> | null = null
  private searchTimer: ReturnType<typeof setTimeout> | null = null
  private generation = 0
  private builtins: City[] | null = null
  private indexCache: { key: unknown; index: CityIndex } | null = null
  private parsedCache: { key: unknown[]; parsed: ToolQuery } | null = null

  constructor(onUpdate: () => void) {
    super(
      EXT_ID,
      {
        query: '',
        data: null,
        loading: true,
        error: null,
        now: Date.now(),
        selectedIndex: OMNIBAR_INDEX,
        checked: [],
        detailFocused: false,
        searchText: '',
        searchResults: [],
        searching: false,
      },
      onUpdate
    )
  }

  connect(): void {
    this.syncSearchPlaceholder()
    window.core?.shell?.registerShellActions(() => this.getKeyActions())
    this.cleanups.push(() => window.core?.shell?.registerShellActions(null))
    // Another row or query: the detail starts at the top, focus back on the list.
    this.cleanups.push(this.detailPanel.follow(this.store, (s) => `${s.selectedIndex}|${s.query}`))
    // Live clock only while the tool is open.
    this.tickTimer = setInterval(() => this.store.setState({ now: Date.now() }), TICK_MS)
    void this.load('list')
  }

  disconnect(): void {
    if (this.tickTimer) clearInterval(this.tickTimer)
    if (this.searchTimer) clearTimeout(this.searchTimer)
    this.tickTimer = null
    this.searchTimer = null
    this.generation++
    this.cleanups.forEach((fn) => fn())
    this.cleanups = []
    this.detailPanel.destroy()
    this.t.destroy()
  }

  syncSearchPlaceholder(): void {
    setToolSearchPlaceholder(this.t.t, 'search.placeholder')
  }

  // ── Data ────────────────────────────────────────────────────────────────────

  private async load(channel: 'list' | 'refresh'): Promise<void> {
    this.store.setState({ loading: true })
    try {
      const data = await invoke<ListResult>(channel)
      this.store.setState({ data, loading: false, error: null })
    } catch (err) {
      // Stale data stays on screen; the error is shown above it.
      this.store.setState({
        loading: false,
        error: err instanceof Error ? err.message : String(err),
      })
    }
    this.afterRowsChanged()
  }

  refresh(): void {
    void this.load('refresh')
  }

  get localTz(): string {
    return this.state.data?.localTz ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  }

  get hour12(): boolean | null {
    return this.state.data?.hour12 ?? null
  }

  get locale(): string {
    return this.t.locale
  }

  get saved(): SavedCity[] {
    return this.state.data?.cities ?? []
  }

  /** Saved cities + built-in aliases, for finding a planner source city in the text. */
  private get index(): CityIndex {
    const saved = this.saved
    if (this.indexCache?.key !== saved) {
      this.builtins ??= builtinCities()
      this.indexCache = {
        key: saved,
        index: new CityIndex([...saved, ...this.builtins], new Set(saved.map((c) => c.id))),
      }
    }
    return this.indexCache.index
  }

  get parsed(): ToolQuery {
    const { query, data } = this.state
    // The planner instant only depends on the minute, not on every tick.
    const minute = Math.floor(this.state.now / 60000)
    const key = [query, data, minute]
    if (this.parsedCache && key.every((k, i) => k === this.parsedCache!.key[i])) {
      return this.parsedCache.parsed
    }
    const parsed = parseToolQuery(query, this.index, { now: this.state.now, localTz: this.localTz })
    this.parsedCache = { key, parsed }
    return parsed
  }

  get rows(): Row[] {
    const q = this.parsed
    const text = q.planner ? '' : fold(q.text)
    const localTz = this.localTz
    const rows: Row[] = []
    const localName = zoneCityName(localTz)
    if (!text || fold(localName).includes(text)) {
      rows.push({ kind: 'local', id: 'local', name: localName, tz: localTz })
    }
    const savedRows = this.saved
      .filter((c) => !text || fold(c.name).includes(text) || fold(c.country ?? '').includes(text))
      .map(
        (c): Row => ({
          kind: 'saved',
          id: c.id,
          name: c.name,
          tz: c.tz,
          country: c.country,
          city: c,
        })
      )
    rows.push(...this.sortRows(savedRows, q.sort))
    if (text && this.state.searchText === q.text) {
      const savedIds = new Set(this.saved.map((c) => c.id))
      for (const c of this.state.searchResults) {
        if (savedIds.has(c.id)) continue
        rows.push({ kind: 'add', id: c.id, name: c.name, tz: c.tz, country: c.country, city: c })
      }
    }
    return rows
  }

  private sortRows(rows: Row[], sort: SortKey | null): Row[] {
    if (!sort) return rows
    const now = this.state.now
    const sorted = [...rows]
    if (sort === 'name') sorted.sort((a, b) => a.name.localeCompare(b.name, this.locale))
    else if (sort === 'offset')
      sorted.sort((a, b) => offsetMinutes(now, a.tz) - offsetMinutes(now, b.tz))
    else sorted.sort((a, b) => (a.city as SavedCity).addedAt - (b.city as SavedCity).addedAt)
    return sorted
  }

  get selected(): Row | null {
    return this.rows[this.state.selectedIndex] ?? null
  }

  /**
   * The row Enter acts on: the selected row, or, from the omnibar with free text
   * typed, the first result (no row is highlighted then; the footer names it).
   */
  get target(): Row | null {
    if (this.selected) return this.selected
    return this.parsed.text.trim() ? (this.rows[0] ?? null) : null
  }

  /** The instant the rows show: the planner slot, else now. */
  get instant(): number {
    return this.parsed.planner?.at.getTime() ?? this.state.now
  }

  view(row: Row): RowView {
    const at = this.instant
    const localTz = this.localTz
    return {
      time: formatTime(at, row.tz, this.locale, this.hour12),
      work: this.parsed.planner ? workClass(at, row.tz) : null,
      day: calendarDayDiff(at, row.tz, localTz),
      diff: formatDiff(offsetMinutes(at, row.tz) - offsetMinutes(at, localTz), this.t.t),
      daytime: isDaytime(at, row.tz),
    }
  }

  dayLabel(day: number): string {
    const t = this.t.t
    return day > 0 ? t('day.tomorrow') : day < 0 ? t('day.yesterday') : t('day.today')
  }

  get summary(): string {
    const t = this.t.t
    const count = this.saved.length
    const parts = [t('summary.cities', { count }, count)]
    if (this.state.checked.length)
      parts.push(t('summary.selected', { count: this.state.checked.length }))
    return parts.join(' · ')
  }

  get plannerHeader(): string | null {
    const p = this.parsed.planner
    if (!p) return null
    const tz = p.source.kind === 'city' ? p.source.city.tz : p.source.tz
    return this.t.t('section.planner', {
      time: formatTime(p.at, tz, this.locale, this.hour12),
      place: placeLabel(p.source),
    })
  }

  isChecked(id: string): boolean {
    return this.state.checked.includes(id)
  }

  // ── Query ───────────────────────────────────────────────────────────────────

  setQuery(query: string): void {
    if (query === this.state.query) return
    this.store.setState({ query, selectedIndex: releaseListFocus(this.state.selectedIndex) })
    this.scheduleSearch()
    window.core?.shell?.refreshShellActions()
  }

  private scheduleSearch(): void {
    if (this.searchTimer) clearTimeout(this.searchTimer)
    this.searchTimer = null
    const q = this.parsed
    const text = q.planner ? '' : q.text
    const generation = ++this.generation
    if (!text) {
      this.store.setState({ searchText: '', searchResults: [], searching: false })
      return
    }
    this.store.setState({ searching: true })
    this.searchTimer = setTimeout(() => void this.search(text, generation), SEARCH_DEBOUNCE_MS)
  }

  private async search(text: string, generation: number): Promise<void> {
    try {
      const res = await invoke<SearchResult>('search', { query: text })
      if (generation !== this.generation) return
      this.store.setState({ searchText: text, searchResults: res.cities, searching: false })
    } catch (err) {
      if (generation !== this.generation) return
      logCaughtError(EXT_ID, err, 'search')
      this.store.setState({ searchText: text, searchResults: [], searching: false })
    }
    this.afterRowsChanged()
  }

  private afterRowsChanged(): void {
    const { selectedIndex } = this.state
    const next = clampListFocus(selectedIndex, this.rows.length)
    if (next !== selectedIndex) this.store.setState({ selectedIndex: next })
    window.core?.shell?.refreshShellActions()
  }

  setSelectedIndex(index: number | ((prev: number) => number)): void {
    const prev = this.state.selectedIndex
    const raw = typeof index === 'function' ? index(prev) : index
    const next = Math.min(Math.max(raw, OMNIBAR_INDEX), this.rows.length - 1)
    syncOmniBarFocus(prev, next)
    this.focusRow(next)
  }

  private focusRow(index: number): void {
    this.store.setState({ selectedIndex: index })
    window.core?.shell?.refreshShellActions()
  }

  // ── Multi-select ────────────────────────────────────────────────────────────

  private setChecked(ids: string[]): void {
    this.store.setState({ checked: ids })
    window.core?.shell?.refreshShellActions()
  }

  toggleChecked(row: Row): void {
    if (row.kind !== 'saved') return
    const { checked } = this.state
    this.setChecked(
      checked.includes(row.id) ? checked.filter((id) => id !== row.id) : [...checked, row.id]
    )
  }

  private toggleCurrent(): void {
    const row = this.selected
    if (!row) return
    this.toggleChecked(row)
    this.setSelectedIndex((i) => i + 1)
  }

  toggleAll(): void {
    const ids = this.rows.filter((r) => r.kind === 'saved').map((r) => r.id)
    const all = ids.length > 0 && ids.every((id) => this.isChecked(id))
    this.setChecked(all ? [] : ids)
  }

  clearChecked(): void {
    this.setChecked([])
  }

  // ── Actions ─────────────────────────────────────────────────────────────────

  private toast(message: string, type: 'success' | 'error' = 'success'): void {
    window.UI?.toast?.(message, { type })
  }

  private async copy(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text)
      this.toast(this.t.t('toast.copied'))
    } catch (err) {
      logCaughtError(EXT_ID, err, 'clipboard.writeText')
    }
  }

  async addCity(row: Row): Promise<void> {
    try {
      const data = await invoke<ListResult>('add', { id: row.id })
      this.store.setState({ data })
      this.toast(this.t.t('toast.added', { name: row.name }))
      this.setOmniBar('')
    } catch (err) {
      this.toast(err instanceof Error ? err.message : String(err), 'error')
    }
    this.afterRowsChanged()
  }

  /** Rows a copy acts on: the checked ones (local first), else the selected one. */
  private copyRows(): Row[] {
    const { checked } = this.state
    if (checked.length) return this.rows.filter((r) => r.kind === 'saved' && checked.includes(r.id))
    const row = this.target
    return row ? [row] : []
  }

  /** "15:00 İstanbul = 21:00 Tokyo = 07:00 New York" for the planner slot. */
  get plannerText(): string {
    const p = this.parsed.planner
    if (!p) return ''
    const sourceName = placeLabel(p.source)
    const sourceTz = p.source.kind === 'city' ? p.source.city.tz : p.source.tz
    const { checked } = this.state
    const others = this.rows.filter(
      (r) =>
        r.kind !== 'add' && r.tz !== sourceTz && (checked.length === 0 || checked.includes(r.id))
    )
    const seen = new Set<string>()
    const places = [
      { name: sourceName, tz: sourceTz },
      ...others.map((r) => ({ name: r.name, tz: r.tz })),
    ].filter((p) => (seen.has(`${p.name}|${p.tz}`) ? false : (seen.add(`${p.name}|${p.tz}`), true)))
    return plannerCopyText(p.at, places, this.locale, this.hour12)
  }

  async primaryAction(): Promise<void> {
    const row = this.target
    if (row?.kind === 'add' && this.state.checked.length === 0) {
      await this.addCity(row)
      return
    }
    if (this.parsed.planner) {
      await this.copy(this.plannerText)
      return
    }
    const rows = this.copyRows()
    if (!rows.length) return
    const at = this.instant
    await this.copy(
      rows.map((r) => `${r.name} ${formatTime(at, r.tz, this.locale, this.hour12)}`).join('\n')
    )
  }

  get removeTargets(): string[] {
    if (this.state.checked.length) return this.state.checked
    const row = this.selected
    return row?.kind === 'saved' ? [row.id] : []
  }

  async removeSelected(): Promise<void> {
    const ids = this.removeTargets
    if (!ids.length) return
    try {
      const data = await invoke<ListResult>('remove', { ids })
      this.store.setState({ data, checked: [] })
      this.toast(this.t.t('toast.removed', { count: ids.length }, ids.length))
    } catch (err) {
      this.toast(err instanceof Error ? err.message : String(err), 'error')
    }
    this.afterRowsChanged()
  }

  /** Ctrl+↑/↓ is only meaningful in the manual order (no sort, no filter). */
  get canReorder(): boolean {
    const q = this.parsed
    return this.selected?.kind === 'saved' && !q.sort && (q.planner !== null || !q.text)
  }

  async move(delta: -1 | 1): Promise<void> {
    const row = this.selected
    if (!row || row.kind !== 'saved' || !this.canReorder) return
    const ids = this.saved.map((c) => c.id)
    const from = ids.indexOf(row.id)
    const to = from + delta
    if (from < 0 || to < 0 || to >= ids.length) return
    ;[ids[from], ids[to]] = [ids[to], ids[from]]
    // Optimistic: reorder locally, then persist.
    const byId = new Map(this.saved.map((c) => [c.id, c]))
    const data = this.state.data!
    this.store.setState({
      data: { ...data, cities: ids.map((id) => byId.get(id)!) },
      selectedIndex: this.state.selectedIndex + delta,
    })
    try {
      const fresh = await invoke<ListResult>('reorder', { ids })
      this.store.setState({ data: fresh })
    } catch (err) {
      this.store.setState({ data })
      this.toast(err instanceof Error ? err.message : String(err), 'error')
    }
    window.core?.shell?.refreshShellActions()
  }

  installGweather(): void {
    window.core?.shell?.openTool?.('com.nuxy.packages', GWEATHER_PACKAGES)
  }

  // ── Ctrl+K ──────────────────────────────────────────────────────────────────

  private setOmniBar(value: string): void {
    window.core?.shell?.controlOmniBar?.({ type: 'set', value })
  }

  private sortMenu(): ShellAction {
    const t = this.t.t
    return {
      id: 'world-clock-sort',
      label: t('menu.sort'),
      section: 'filters',
      showInMenu: true,
      children: SORTS.map((sort) => {
        const token = `@sort:${sort}`
        const active = hasToken(this.state.query, token)
        return {
          id: `world-clock-sort-${sort}`,
          label: `${t(`menu.sorts.${sort}`)} · ${token}`,
          checked: active,
          showInMenu: true,
          handler: () => this.setOmniBar(applyToken(this.state.query, token)),
        }
      }),
    }
  }

  private primaryLabel(): string {
    const t = this.t.t
    if (this.target?.kind === 'add' && !this.state.checked.length) return t('actions.add')
    return this.parsed.planner ? t('actions.copyPlanner') : t('actions.copy')
  }

  getKeyActions(): ShellAction[] {
    const t = this.t.t
    const count = this.rows.length
    const { checked } = this.state
    const listFocused = listHasFocus(this.state.selectedIndex)
    const removeCount = this.removeTargets.length
    const savedCount = this.rows.filter((r) => r.kind === 'saved').length
    return [
      listNavKeyAction({
        id: 'world-clock-navigate',
        label: t('actions.navigate'),
        activeOn: () => count > 0 && !this.state.detailFocused,
        getIndex: () => this.state.selectedIndex,
        setIndex: (i) => this.focusRow(i),
        getCount: () => this.rows.length,
      }),
      // Before world-clock-escape: while the detail has focus, Esc returns to the list.
      ...this.detailPanel.actions(
        'world-clock-detail',
        {
          scroll: t('actions.scrollDetail'),
          focus: t('actions.focusDetail'),
          back: t('actions.focusList'),
          breadcrumb: [this.selected?.name ?? ''],
        },
        // Enter already copies / adds the city: only → enters the panel.
        { focusable: true, enabled: () => this.selected !== null, enterFocuses: false }
      ),
      pairedKeyAction({
        id: 'world-clock-reorder',
        label: t('actions.reorder'),
        modifiers: ['ctrl'],
        activeOn: () => this.canReorder,
        negative: () => void this.move(-1),
        positive: () => void this.move(1),
      }),
      {
        id: 'world-clock-primary',
        key: 'Enter',
        label: this.primaryLabel(),
        hint: '↵',
        activeOn: () => this.target !== null || checked.length > 0 || this.parsed.planner !== null,
        handler: () => this.primaryAction(),
      },
      {
        id: 'world-clock-toggle',
        key: ' ',
        label: t('actions.toggle'),
        hint: 'Space',
        activeOn: () => listFocused && this.selected?.kind === 'saved',
        handler: () => this.toggleCurrent(),
      },
      {
        id: 'world-clock-select-all',
        key: 'a',
        modifiers: ['ctrl'],
        label: t('actions.selectAll'),
        section: 'actions',
        showInMenu: savedCount > 0,
        // In the omnibar Ctrl+A selects its text; the palette works from anywhere.
        activeOn: () => listFocused && savedCount > 0,
        menuActiveOn: () => savedCount > 0,
        handler: () => this.toggleAll(),
      },
      {
        id: 'world-clock-remove',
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
        // Remove only once Delete is released, so the auto-repeat can't hit the next row.
        handler: () => {
          void waitForKeyRelease('Delete', KEY_RELEASE_TIMEOUT_MS).then(() => this.removeSelected())
        },
      },
      {
        id: 'world-clock-escape',
        key: 'Escape',
        label: t('actions.clearSelection'),
        breadcrumb: [t('summary.selected', { count: this.state.checked.length })],
        hint: 'Esc',
        activeOn: () => this.state.checked.length > 0,
        handler: () => this.clearChecked(),
      },
      {
        id: 'world-clock-refresh',
        key: 'r',
        modifiers: ['ctrl'],
        label: t('actions.refresh'),
        section: 'actions',
        showInMenu: true,
        handler: () => this.refresh(),
      },
      this.sortMenu(),
      {
        id: 'world-clock-clear-filters',
        label: t('menu.clear'),
        section: 'filters',
        showInMenu: true,
        activeOn: () => this.parsed.sort !== null,
        handler: () => this.setOmniBar(removeToken(this.state.query, 'all')),
      },
      ...(this.state.data && !this.state.data.gweather
        ? [
            {
              id: 'world-clock-install-gweather',
              label: t('actions.installGweather'),
              section: 'actions',
              showInMenu: true,
              handler: () => this.installGweather(),
            },
          ]
        : []),
    ]
  }
}
