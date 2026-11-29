import type { ShellAction } from '@nuxyorg/core'
import { logCaughtError } from '@nuxyorg/core'
import { BaseExtensionController, setToolSearchPlaceholder } from '@nuxyorg/extension-sdk'
import {
  OMNIBAR_INDEX,
  clampListFocus,
  listHasFocus,
  listNavKeyAction,
  moveListFocus,
  releaseListFocus,
} from '../ui-default/src/hooks/list-focus.ts'
import type {
  AppRow,
  Category,
  ProcRow,
  SortKey,
  StopResult,
  StopTargetPayload,
  View,
} from './types.ts'
import { formatBytes, formatPct, formatRate, formatTemp } from './utils/format.ts'
import { EXT_ID, invoke } from './utils/ipc.ts'

/** One visible line of the list: an app, a process of an expanded app, or a flat process. */
export type Item =
  | { type: 'app'; key: string; row: AppRow }
  | { type: 'proc'; key: string; row: ProcRow; parent: AppRow | null }

export type ColumnId = 'name' | 'pid' | 'cpu' | 'memory' | 'io'

/** One column of the process table; `total` is the system-wide value shown in its header. */
export interface Column {
  id: ColumnId
  label: string
  total: string | null
  sorted: boolean
}

const MINIMAL_COLUMNS: ColumnId[] = ['name', 'cpu', 'memory', 'io']
const DETAILED_COLUMNS: ColumnId[] = ['name', 'pid', 'cpu', 'memory', 'io']
const SORT_COLUMN: Record<SortKey, ColumnId> = { cpu: 'cpu', memory: 'memory', io: 'io' }

export interface MonitorViewState {
  loaded: boolean
  view: View | null
  error: string | null
  query: string
  /** `-1`: the omnibar has focus and no row is selected (list focus rule). */
  selectedIndex: number
  sort: SortKey
  /** Null: the `groupByApp` setting decides. */
  groupByApp: boolean | null
  /** Null: the `detailedView` setting decides. */
  detailed: boolean | null
  expanded: string[]
  paused: boolean
  /** Last stop outcome per row key. */
  status: Record<string, StopResult>
  busyKey: string | null
}

/** Memory first: it moves far less than CPU, so the rows stay put. */
const SORTS: SortKey[] = ['memory', 'cpu', 'io']
const RETRY_MS = 2000
/** IO pressure with every disk below this busy %: the wait is not on a local disk. */
const STALLED_DISK_PCT = 10

export class SystemMonitorController extends BaseExtensionController<MonitorViewState> {
  private timer: ReturnType<typeof setTimeout> | null = null
  private generation = 0
  private connected = false

  constructor(onUpdate: () => void) {
    super(
      EXT_ID,
      {
        loaded: false,
        view: null,
        error: null,
        query: '',
        selectedIndex: OMNIBAR_INDEX,
        sort: 'memory',
        groupByApp: null,
        detailed: null,
        expanded: [],
        paused: false,
        status: {},
        busyKey: null,
      },
      onUpdate
    )
  }

  syncSearchPlaceholder(): void {
    setToolSearchPlaceholder(this.t.t, 'search.placeholder')
  }

  connect(): void {
    this.connected = true
    this.syncSearchPlaceholder()
    window.core?.shell?.registerShellActions(() => this.getKeyActions())
    this.cleanups.push(() => window.core?.shell?.registerShellActions(null))
    void this.begin()
  }

  disconnect(): void {
    if (!this.connected) return
    this.connected = false
    this.clearTimer()
    this.generation++
    this.cleanups.forEach((fn) => fn())
    this.cleanups = []
    this.t.destroy()
    // The backend drops its samples: nothing is kept while the tool is closed.
    invoke('stop').catch((err) => logCaughtError(EXT_ID, err, 'stop'))
  }

  private async begin(): Promise<void> {
    try {
      await invoke('start')
    } catch (err) {
      logCaughtError(EXT_ID, err, 'start')
    }
    if (this.connected) await this.load()
  }

  // ── Sampling ────────────────────────────────────────────────────────────────

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  /** Next sample after the interval; skipped while paused or while the window is hidden. */
  private schedule(ms: number): void {
    this.clearTimer()
    if (!this.connected || this.state.paused) return
    this.timer = setTimeout(() => {
      this.timer = null
      if (document.visibilityState === 'hidden') this.schedule(ms)
      else void this.load()
    }, ms)
  }

  async load(): Promise<void> {
    const generation = ++this.generation
    this.clearTimer()
    const s = this.state
    try {
      const view = await invoke<View>('snapshot', {
        query: s.query,
        sort: s.sort,
        ...(s.groupByApp === null ? {} : { groupByApp: s.groupByApp }),
        expanded: s.expanded,
      })
      if (generation !== this.generation) return
      const prevKey = this.selected?.key
      this.store.setState({ loaded: true, error: null, view })
      const items = this.items
      const at = prevKey ? items.findIndex((i) => i.key === prevKey) : -1
      const selectedIndex = at >= 0 ? at : clampListFocus(this.state.selectedIndex, items.length)
      if (selectedIndex !== this.state.selectedIndex) this.store.setState({ selectedIndex })
      window.core?.shell?.refreshShellActions()
      if (generation === this.generation) this.schedule(view.intervalMs)
    } catch (err) {
      if (generation !== this.generation) return
      this.store.setState({ loaded: true, error: err instanceof Error ? err.message : String(err) })
      this.schedule(RETRY_MS)
    }
  }

  setQuery(query: string): void {
    if (query === this.state.query && this.state.loaded) return
    this.store.setState({ query, selectedIndex: releaseListFocus(this.state.selectedIndex) })
    void this.load()
  }

  togglePause(): void {
    const paused = !this.state.paused
    this.store.setState({ paused })
    window.core?.shell?.refreshShellActions()
    if (paused) this.clearTimer()
    else void this.load()
  }

  cycleSort(): void {
    const next = SORTS[(SORTS.indexOf(this.state.sort) + 1) % SORTS.length]
    this.store.setState({ sort: next })
    void this.load()
  }

  toggleGrouping(): void {
    const top = listHasFocus(this.state.selectedIndex) ? 0 : OMNIBAR_INDEX
    this.store.setState({ groupByApp: !this.groupByApp, selectedIndex: top })
    void this.load()
  }

  /** Minimal ↔ detailed. Only the layout changes: no new sample. */
  toggleDetailed(): void {
    this.store.setState({ detailed: !this.detailed })
    window.core?.shell?.refreshShellActions()
  }

  // ── Derived ─────────────────────────────────────────────────────────────────

  get detailed(): boolean {
    return this.state.detailed ?? this.view?.detailedView ?? false
  }

  /** Table columns of the current view, with the system totals for their headers. */
  get columns(): Column[] {
    const t = this.t.t
    const m = this.view?.meters
    const memPct =
      m && m.memory.totalBytes > 0 ? (m.memory.usedBytes / m.memory.totalBytes) * 100 : null
    const diskBps = m ? m.disks.reduce((a, d) => a + d.readBps + d.writeBps, 0) : null
    const totals: Record<ColumnId, string | null> = {
      name: null,
      pid: null,
      cpu: m ? formatPct(m.cpu.pct) : null,
      memory: memPct !== null ? formatPct(memPct) : null,
      io: diskBps !== null ? formatRate(diskBps) : null,
    }
    const sorted = SORT_COLUMN[this.state.sort]
    return (this.detailed ? DETAILED_COLUMNS : MINIMAL_COLUMNS).map((id) => ({
      id,
      label: t(`column.${id}`),
      total: totals[id],
      sorted: id === sorted,
    }))
  }

  /** Table section of a row (a process of an expanded app is in its app's section). */
  sectionOf(item: Item): Category {
    return item.row.category
  }

  /** Display text of every column for one row. */
  cells(item: Item): Record<ColumnId, string> {
    const r = item.row
    const io = r.ioBps ? formatRate(r.ioBps) : '—'
    if (item.type === 'app') {
      const row = item.row
      const name = this.appName(row)
      return {
        name: row.count > 1 ? `${name} (${row.count})` : name,
        pid: row.count === 1 && row.pids[0] !== undefined ? String(row.pids[0]) : '',
        cpu: formatPct(r.cpuPct),
        memory: formatBytes(r.rssBytes),
        io,
      }
    }
    return {
      name: item.row.name,
      pid: String(item.row.pid),
      cpu: formatPct(r.cpuPct),
      memory: formatBytes(r.rssBytes),
      io,
    }
  }

  get view(): View | null {
    return this.state.view
  }

  get groupByApp(): boolean {
    return this.state.groupByApp ?? this.view?.groupByApp ?? true
  }

  get items(): Item[] {
    const v = this.view
    if (!v) return []
    if (!v.groupByApp) {
      return v.procs.map((row) => ({ type: 'proc' as const, key: row.key, row, parent: null }))
    }
    const out: Item[] = []
    for (const row of v.apps) {
      out.push({ type: 'app', key: row.key, row })
      for (const child of row.children) {
        out.push({ type: 'proc', key: child.key, row: child, parent: row })
      }
    }
    return out
  }

  get selected(): Item | null {
    return this.items[this.state.selectedIndex] ?? null
  }

  move(delta: number): void {
    const next = moveListFocus(this.state.selectedIndex, delta, this.items.length)
    this.focusRow(next)
  }

  private focusRow(index: number): void {
    if (index === this.state.selectedIndex) return
    this.store.setState({ selectedIndex: index })
    window.core?.shell?.refreshShellActions()
  }

  /** Space and ←→ belong to the list only once ArrowDown moved focus into it. */
  private get listKeysActive(): boolean {
    return listHasFocus(this.state.selectedIndex)
  }

  private setExpanded(key: string, open: boolean): void {
    const rest = this.state.expanded.filter((k) => k !== key)
    this.store.setState({ expanded: open ? [...rest, key] : rest })
    void this.load()
  }

  expand(): void {
    const item = this.selected
    if (item?.type === 'app' && !item.row.expanded) this.setExpanded(item.key, true)
  }

  collapse(): void {
    const item = this.selected
    if (!item) return
    const app = item.type === 'app' ? item.row : item.parent
    if (!app || !this.state.expanded.includes(app.key)) return
    const at = this.items.findIndex((i) => i.key === app.key)
    if (at >= 0) this.store.setState({ selectedIndex: at })
    this.setExpanded(app.key, false)
  }

  private stopOf(item: Item | null): { stop: string | null; force: string | null } {
    if (!item) return { stop: null, force: null }
    return { stop: item.row.stop, force: item.row.forceStop }
  }

  blockedText(item: Item): string | null {
    const t = this.t.t
    const r = item.row
    if (r.blocked) return t(`blocked.${r.blocked}`)
    if (item.type === 'app' && !item.row.stop && item.row.count > 1) return t('blocked.group')
    return null
  }

  statusText(key: string): string | null {
    const t = this.t.t
    if (this.state.busyKey === key) return t('status.stopping')
    const s = this.state.status[key]
    if (!s) return null
    switch (s.outcome) {
      case 'missing':
        return t('status.missing', {
          program: s.missing?.program ?? '?',
          pkg: s.missing?.pkg ?? '?',
        })
      case 'failed':
        return t('status.failed', { message: s.message ?? '' })
      case 'blocked':
        return s.reason ? t(`blocked.${s.reason}`) : t('status.blocked')
      default:
        return t(`status.${s.outcome}`)
    }
  }

  // ── Text ────────────────────────────────────────────────────────────────────

  /** Display name of an app row (kernel threads and containers are named here). */
  appName(row: AppRow): string {
    const t = this.t.t
    if (row.kind === 'kernel') return t('group.kernel')
    if (row.kind === 'container') return t('group.container', { name: row.name })
    return row.name
  }

  get verdictTitle(): string {
    const t = this.t.t
    const v = this.view?.verdict
    if (!v) return ''
    const unit = this.view?.temperatureUnit ?? 'c'
    const pct = Math.round(v.pct)
    if (v.kind === 'calm') return t('verdict.calm')
    if (v.kind === 'heat') {
      const vars = { sensor: v.heat?.label ?? '', temp: formatTemp(v.heat?.celsius ?? 0, unit) }
      return t(v.heat?.throttling ? 'verdict.throttling' : 'verdict.heat', vars)
    }
    if (v.source === 'fallback') {
      if (v.kind === 'cpu') return t('verdict.cpuFallback', { pct: formatPct(v.pct) })
      if (v.kind === 'memory') {
        return t('verdict.memoryFallback', { available: formatBytes(v.availableBytes) })
      }
      return t('verdict.ioFallback', { disk: v.disk?.name ?? '', pct: formatPct(v.pct) })
    }
    const busy = v.level === 'busy' ? 'Busy' : ''
    if (v.kind === 'memory') {
      return t(`verdict.memory${busy}`, { available: formatBytes(v.availableBytes) })
    }
    return t(`verdict.${v.kind}${busy}`, { pct })
  }

  get verdictDetail(): string {
    const t = this.t.t
    const v = this.view?.verdict
    if (!v || v.kind === 'calm') return ''
    const parts: string[] = []
    const c = v.culprit
    if (v.kind === 'cpu' || v.kind === 'heat') {
      if (c) parts.push(t('verdict.top', { name: c.name, cpu: formatPct(c.cpuPct) }))
    } else if (v.kind === 'memory') {
      if (c) {
        parts.push(
          t(c.growthBytes > 0 ? 'verdict.growing' : 'verdict.biggest', {
            name: c.name,
            memory: formatBytes(c.rssBytes),
          })
        )
      }
      if (v.swapInBps > 0) parts.push(t('verdict.swapping', { rate: formatRate(v.swapInBps) }))
    } else if (v.kind === 'io') {
      if (c && (c.ioBps ?? 0) > 0) {
        parts.push(t('verdict.reader', { name: c.name, rate: formatRate(c.ioBps ?? 0) }))
      } else if (c) {
        parts.push(t('verdict.waiting', { name: c.name, count: c.waiting }))
      } else if (v.disk && v.disk.busyPct < STALLED_DISK_PCT) {
        // PSI says tasks wait on I/O, yet no local disk is busy.
        parts.push(t('verdict.stalled'))
      } else if (v.systemIo && v.disk) {
        parts.push(t('verdict.system', { disk: v.disk.name, busy: formatPct(v.disk.busyPct) }))
      }
    }
    return parts.join(' ')
  }

  // ── Actions ─────────────────────────────────────────────────────────────────

  async stop(force: boolean): Promise<void> {
    const item = this.selected
    if (!item || this.state.busyKey) return
    const target: StopTargetPayload =
      item.type === 'app'
        ? { kind: 'group', key: item.key }
        : { kind: 'process', pid: item.row.pid }
    this.store.setState({ busyKey: item.key })
    window.core?.shell?.refreshShellActions()
    let result: StopResult
    try {
      result = await invoke<StopResult>('stopProcess', { target, force })
    } catch (err) {
      logCaughtError(EXT_ID, err, 'stopProcess')
      result = { outcome: 'failed', message: err instanceof Error ? err.message : String(err) }
    }
    this.store.setState({ busyKey: null, status: { ...this.state.status, [item.key]: result } })
    const text = this.statusText(item.key)
    if (text) {
      const ok = result.outcome === 'stopped' || result.outcome === 'gone'
      window.UI?.toast?.(text, ok ? undefined : { type: 'error' })
    }
    await this.load()
  }

  private async copy(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text)
      window.UI?.toast?.(this.t.t('actions.copied'))
    } catch (err) {
      logCaughtError(EXT_ID, err, 'clipboard.writeText')
    }
  }

  getKeyActions(): ShellAction[] {
    const t = this.t.t
    const item = this.selected
    const idle = () => this.state.busyKey === null
    const { stop, force } = this.stopOf(item)
    const sortLabel = t(`sort.${this.state.sort}`)
    return [
      listNavKeyAction({
        id: 'sm-nav',
        label: t('actions.navigate'),
        activeOn: () => this.items.length > 0,
        getIndex: () => this.state.selectedIndex,
        setIndex: (i) => this.focusRow(i),
        getCount: () => this.items.length,
      }),
      {
        id: 'sm-expand-right',
        key: 'ArrowRight',
        label: t('actions.expand'),
        hint: '→',
        activeOn: () =>
          this.listKeysActive && this.selected?.type === 'app' && !this.selected.row.expanded,
        handler: () => this.expand(),
      },
      {
        id: 'sm-expand-left',
        key: 'ArrowLeft',
        label: '',
        activeOn: () => {
          const s = this.selected
          const app = s?.type === 'app' ? s.row : s?.type === 'proc' ? s.parent : null
          return this.listKeysActive && !!app?.expanded
        },
        handler: () => this.collapse(),
      },
      {
        id: 'sm-stop',
        key: 'Delete',
        label: stop?.startsWith('pkexec') ? t('actions.stopAdmin') : t('actions.stop'),
        hint: 'Del',
        trigger: 'hold',
        activeOn: () => idle() && !!this.stopOf(this.selected).stop,
        handler: () => void this.stop(false),
      },
      {
        id: 'sm-force-stop',
        key: 'Delete',
        modifiers: ['shift'],
        label: t('actions.forceStop'),
        hint: ['⇧', 'Del'],
        trigger: 'hold',
        section: 'actions',
        showInMenu: !!force,
        activeOn: () => idle() && !!this.stopOf(this.selected).force,
        handler: () => void this.stop(true),
      },
      {
        id: 'sm-sort',
        key: 'Tab',
        label: t('actions.sort', { sort: sortLabel }),
        hint: 'Tab',
        handler: () => this.cycleSort(),
      },
      {
        id: 'sm-group',
        key: 'g',
        modifiers: ['ctrl'],
        label: this.groupByApp ? t('actions.byProcess') : t('actions.byApp'),
        hint: ['⌃', 'G'],
        section: 'actions',
        showInMenu: true,
        handler: () => this.toggleGrouping(),
      },
      {
        id: 'sm-view',
        key: 'd',
        modifiers: ['ctrl'],
        label: this.detailed ? t('actions.minimal') : t('actions.detailed'),
        hint: ['⌃', 'D'],
        section: 'actions',
        showInMenu: true,
        handler: () => this.toggleDetailed(),
      },
      {
        id: 'sm-pause',
        key: ' ',
        label: this.state.paused ? t('actions.resume') : t('actions.pause'),
        hint: 'Space',
        activeOn: () => this.listKeysActive,
        handler: () => this.togglePause(),
      },
      {
        id: 'sm-copy',
        key: 'c',
        modifiers: ['ctrl'],
        label: item?.type === 'app' ? t('actions.copyPids') : t('actions.copyPid'),
        hint: ['⌃', 'C'],
        section: 'actions',
        showInMenu: !!item,
        activeOn: () => !!this.selected,
        handler: () => {
          const s = this.selected
          if (!s) return
          void this.copy(s.type === 'app' ? s.row.pids.join(' ') : String(s.row.pid))
        },
      },
    ]
  }
}
