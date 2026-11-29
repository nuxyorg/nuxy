import type { ShellAction } from '@nuxyorg/core'
import { logCaughtError } from '@nuxyorg/core'
import { BaseExtensionController, setToolSearchPlaceholder } from '@nuxyorg/extension-sdk'
import {
  OMNIBAR_INDEX,
  clampListFocus,
  listNavKeyAction,
  moveListFocus,
  releaseListFocus,
} from '../ui-default/src/hooks/list-focus.ts'
import type { Details, ListResult, Row, StopResult } from './types.ts'
import { deeplinkQuery } from './utils/deeplink.ts'
import { formatDuration, formatKb } from './utils/format.ts'
import { EXT_ID, invoke } from './utils/ipc.ts'
import { DetailPanel } from '../shared/detail-panel.ts'

export interface PortFinderViewState {
  /** The detail panel has keyboard focus: ↑↓ scroll it instead of the list. */
  detailFocused: boolean
  loaded: boolean
  query: string
  result: ListResult | null
  error: string | null
  /** `-1`: the omnibar has focus and no row is selected (list focus rule). */
  selectedIndex: number
  details: Details | null
  /** Last stop outcome per row key. */
  status: Record<string, StopResult>
  /** Row key being stopped. */
  busyKey: string | null
}

export interface PropRow {
  label: string
  value: string
}

const MAX_TAKEN_SHOWN = 5

export class PortFinderController extends BaseExtensionController<PortFinderViewState> {
  readonly detailPanel = new DetailPanel({
    isFocused: () => this.state.detailFocused,
    setFocused: (detailFocused) => this.store.setState({ detailFocused }),
    refresh: () => window.core?.shell?.refreshShellActions(),
  })
  private pollTimer: ReturnType<typeof setTimeout> | null = null
  private generation = 0
  private detailsGeneration = 0
  private connected = false

  constructor(onUpdate: () => void) {
    super(
      EXT_ID,
      {
        loaded: false,
        query: '',
        result: null,
        error: null,
        selectedIndex: OMNIBAR_INDEX,
        details: null,
        status: {},
        busyKey: null,
        detailFocused: false,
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
    void this.load()
  }

  disconnect(): void {
    if (!this.connected) return
    this.connected = false
    this.stopPolling()
    this.generation++
    this.cleanups.forEach((fn) => fn())
    this.cleanups = []
    this.detailPanel.destroy()
    this.t.destroy()
  }

  // ── Loading ─────────────────────────────────────────────────────────────────

  setQuery(query: string): void {
    if (query === this.state.query && this.state.loaded) return
    this.detailPanel.reset()
    this.store.setState({ query, selectedIndex: releaseListFocus(this.state.selectedIndex) })
    void this.load()
  }

  /**
   * A deeplink path fills the omnibar with `:<port>` and nothing else. Stopping always needs
   * a hold in the tool, so a link from outside cannot stop anything.
   */
  applyDeeplink(committed: string): void {
    const q = deeplinkQuery(committed)
    if (q !== null && q !== this.state.query) {
      window.core?.shell?.controlOmniBar?.({ type: 'set', value: q })
    }
  }

  async load(): Promise<void> {
    const generation = ++this.generation
    this.stopPolling()
    try {
      const result = await invoke<ListResult>('list', { query: this.state.query })
      if (generation !== this.generation) return
      const prevKey = this.selected?.key
      const at = prevKey ? result.rows.findIndex((r) => r.key === prevKey) : -1
      const selectedIndex =
        at >= 0 ? at : clampListFocus(this.state.selectedIndex, result.rows.length)
      this.store.setState({ loaded: true, error: null, result, selectedIndex })
      window.core?.shell?.refreshShellActions()
      if (this.selected?.key !== prevKey || !this.state.details) void this.loadDetails()
    } catch (err) {
      if (generation !== this.generation) return
      this.store.setState({ loaded: true, error: err instanceof Error ? err.message : String(err) })
    }
    if (generation === this.generation) this.schedulePoll()
  }

  private stopPolling(): void {
    if (this.pollTimer) clearTimeout(this.pollTimer)
    this.pollTimer = null
  }

  /** Refreshes on the `refreshMs` setting while the tool is open and visible (0: manual). */
  private schedulePoll(): void {
    this.stopPolling()
    const ms = this.state.result?.refreshMs ?? 0
    if (!this.connected || ms <= 0) return
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null
      if (this.state.busyKey || document.visibilityState === 'hidden') this.schedulePoll()
      else void this.load()
    }, ms)
  }

  private async loadDetails(): Promise<void> {
    const row = this.selected
    const generation = ++this.detailsGeneration
    if (!row || row.pid === null) {
      this.store.setState({ details: null })
      return
    }
    try {
      const details = await invoke<Details>('details', {
        pid: row.pid,
        ports: row.sockets.filter((s) => s.proto === 'tcp').map((s) => s.port),
      })
      if (generation === this.detailsGeneration) this.store.setState({ details })
    } catch (err) {
      logCaughtError(EXT_ID, err, 'details')
    }
  }

  // ── Derived ─────────────────────────────────────────────────────────────────

  get rows(): Row[] {
    return this.state.result?.rows ?? []
  }

  get selected(): Row | null {
    return this.rows[this.state.selectedIndex] ?? null
  }

  /** The row Enter acts on: the selected one, or the first result of a typed query. */
  get target(): Row | null {
    if (this.selected) return this.selected
    return this.state.query.trim() ? (this.rows[0] ?? null) : null
  }

  get selectedDetails(): Details | null {
    const d = this.state.details
    return d && d.pid === this.selected?.pid ? d : null
  }

  /** ↑↓: ↓ from the omnibar selects the first row, ↑ on it gives focus back. */
  move(delta: number): void {
    this.focusRow(moveListFocus(this.state.selectedIndex, delta, this.rows.length))
  }

  private focusRow(next: number): void {
    if (next === this.state.selectedIndex) return
    this.detailPanel.reset()
    this.store.setState({ selectedIndex: next, details: null, detailFocused: false })
    window.core?.shell?.refreshShellActions()
    void this.loadDetails()
  }

  private ownerName(row: Row): string {
    const t = this.t.t
    if (row.name) return row.name
    return t('row.unknownOwner', { user: row.user ?? t('row.unknownUser') })
  }

  rowTitle(row: Row): string {
    return `${row.ports.join(', ')} · ${this.ownerName(row)}`
  }

  rowMeta(row: Row): string {
    const t = this.t.t
    const status = this.statusText(row)
    const parts = [
      row.container ? t('row.container', { name: row.container.name }) : null,
      !row.container && row.unit ? t('row.service', { name: row.unit.name }) : null,
      row.process?.commandLine && !row.container ? row.process.commandLine : null,
      row.pid !== null
        ? `${t('row.pid', { pid: row.pid })}${row.morePids.length ? ` ${t('row.morePids', { count: row.morePids.length })}` : ''}`
        : null,
      row.process ? formatDuration(row.process.uptimeSec, t) : null,
      [...new Set(row.sockets.map((s) => s.address))].join(', '),
    ].filter((x): x is string => !!x)
    return status ? `${status} · ${parts.join(' · ')}` : parts.join(' · ')
  }

  blockedText(row: Row): string | null {
    return row.blocked ? this.t.t(`blocked.${row.blocked}`) : null
  }

  statusText(row: Row): string | null {
    const t = this.t.t
    if (this.state.busyKey === row.key) return t('status.stopping')
    const s = this.state.status[row.key]
    if (!s) return null
    switch (s.outcome) {
      case 'still-listening':
        return t('status.still-listening', { by: s.by ?? '?' })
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

  get freeText(): string | null {
    const f = this.state.result?.free
    if (!f) return null
    const t = this.t.t
    if (f.port === null) return t('free.none', { from: f.from })
    if (f.taken.length === 0) return t('free.found', { port: f.port })
    const shown = f.taken.slice(0, MAX_TAKEN_SHOWN).join(', ')
    const taken = f.taken.length > MAX_TAKEN_SHOWN ? `${shown}, …` : shown
    return t('free.foundTaken', { port: f.port, taken })
  }

  get emptyText(): string {
    const t = this.t.t
    const r = this.state.result
    if (r?.filter.type === 'invalid') return t('empty.invalid')
    return this.state.query.trim()
      ? t('empty.noMatch', { query: this.state.query.trim() })
      : t('empty.none')
  }

  get missingText(): string[] {
    return (this.state.result?.missing ?? []).map((m) =>
      this.t.t('required', { program: m.program, pkg: m.pkg })
    )
  }

  processRows(row: Row): PropRow[] {
    const t = this.t.t
    const p = row.process
    const d = this.selectedDetails
    const rows: PropRow[] = [{ label: t('detail.name'), value: this.ownerName(row) }]
    if (row.pid !== null) rows.push({ label: t('detail.pid'), value: String(row.pid) })
    if (row.user || row.uid !== null) {
      rows.push({ label: t('detail.user'), value: row.user ?? String(row.uid) })
    }
    if (p?.commandLine) rows.push({ label: t('detail.command'), value: p.commandLine })
    if (d?.cwd) rows.push({ label: t('detail.cwd'), value: d.cwd })
    if (p) {
      rows.push({ label: t('detail.uptime'), value: formatDuration(p.uptimeSec, t) })
      rows.push({ label: t('detail.cpu'), value: `${p.cpu.toFixed(1)} %` })
      rows.push({ label: t('detail.memory'), value: formatKb(p.rssKb) })
    }
    return rows
  }

  chainText(row: Row): string | null {
    const chain = row.process?.chain ?? []
    return chain.length > 1 ? chain.map((c) => c.name).join(' → ') : null
  }

  unitRows(row: Row): PropRow[] {
    const t = this.t.t
    const rows: PropRow[] = []
    if (row.unit) {
      rows.push({
        label: t('detail.unit'),
        value: row.unit.user ? t('detail.unitUser', { name: row.unit.name }) : row.unit.name,
      })
    }
    if (row.container) {
      rows.push({ label: t('panel.container'), value: row.container.name })
      rows.push({ label: t('detail.image'), value: row.container.image })
      rows.push({ label: t('detail.status'), value: row.container.status })
    }
    return rows
  }

  socketRows(row: Row): PropRow[] {
    const t = this.t.t
    const rows = row.sockets.map((s) => ({
      label: `${s.proto.toUpperCase()} ${s.port}`,
      value: `${s.address} · ${t(`exposure.${s.exposure}`)}`,
    }))
    const d = this.selectedDetails
    if (d) rows.push({ label: t('detail.connections'), value: String(d.connections) })
    return rows
  }

  stopRows(row: Row): PropRow[] {
    const t = this.t.t
    const blocked = this.blockedText(row)
    if (blocked) return [{ label: t('detail.blocked'), value: blocked }]
    const rows: PropRow[] = []
    if (row.stop) rows.push({ label: t('detail.stop'), value: row.stop.display })
    if (row.forceStop) rows.push({ label: t('detail.force'), value: row.forceStop.display })
    if (row.stop?.via) rows.push({ label: '', value: t('detail.via', { via: row.stop.via }) })
    return rows
  }

  // ── Actions ─────────────────────────────────────────────────────────────────

  async stop(force: boolean): Promise<void> {
    const row = this.selected
    if (!row || this.state.busyKey) return
    const elevate = this.state.status[row.key]?.outcome === 'permission'
    this.store.setState({ busyKey: row.key })
    window.core?.shell?.refreshShellActions()
    let result: StopResult
    try {
      result = await invoke<StopResult>('stop', { key: row.key, force, elevate })
    } catch (err) {
      logCaughtError(EXT_ID, err, 'stop')
      result = { outcome: 'failed', message: err instanceof Error ? err.message : String(err) }
    }
    this.store.setState({ busyKey: null, status: { ...this.state.status, [row.key]: result } })
    const text = this.statusText(row)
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

  private async call(channel: string, payload: unknown): Promise<void> {
    try {
      await invoke(channel, payload)
    } catch (err) {
      logCaughtError(EXT_ID, err, channel)
    }
  }

  private get tcpPort(): number | null {
    return this.target?.sockets.find((s) => s.proto === 'tcp')?.port ?? null
  }

  async enter(): Promise<void> {
    const free = this.state.result?.free
    if (free) {
      if (free.port !== null) await this.copy(String(free.port))
      return
    }
    const port = this.tcpPort
    if (port !== null) await this.call('openPort', { port })
  }

  // ── Shell actions ───────────────────────────────────────────────────────────

  getKeyActions(): ShellAction[] {
    const t = this.t.t
    const free = this.state.result?.free ?? null
    const row = this.selected
    const idle = () => this.state.busyKey === null
    const elevate = row ? this.state.status[row.key]?.outcome === 'permission' : false
    return [
      listNavKeyAction({
        id: 'pf-nav',
        label: t('actions.navigate'),
        activeOn: () => this.rows.length > 0 && !this.state.detailFocused,
        getIndex: () => this.state.selectedIndex,
        setIndex: (i) => this.focusRow(i),
        getCount: () => this.rows.length,
      }),
      ...this.detailPanel.actions(
        'pf',
        {
          scroll: t('actions.scrollDetail'),
          focus: t('actions.focusDetail'),
          back: t('actions.focusList'),
          breadcrumb: [row?.name ?? ''],
        },
        // Enter already opens / copies the port: only → enters the panel.
        { focusable: true, enabled: () => this.selected !== null, enterFocuses: false }
      ),
      {
        id: 'pf-enter',
        key: 'Enter',
        label: free ? t('actions.copyPort') : t('actions.open'),
        hint: '↵',
        activeOn: () =>
          this.state.result?.free ? this.state.result.free.port !== null : this.tcpPort !== null,
        handler: () => void this.enter(),
      },
      {
        id: 'pf-stop',
        key: 'Delete',
        label: elevate || row?.stop?.elevated ? t('actions.stopAdmin') : t('actions.stop'),
        hint: 'Del',
        trigger: 'hold',
        activeOn: () => idle() && !!this.selected?.stop,
        handler: () => void this.stop(false),
      },
      {
        id: 'pf-force-stop',
        key: 'Delete',
        modifiers: ['shift'],
        label: t('actions.forceStop'),
        hint: ['⇧', 'Del'],
        trigger: 'hold',
        section: 'actions',
        showInMenu: !!row?.forceStop,
        activeOn: () => idle() && !!this.selected?.forceStop,
        handler: () => void this.stop(true),
      },
      {
        id: 'pf-copy-pid',
        key: 'c',
        modifiers: ['ctrl'],
        label: t('actions.copyPid'),
        hint: ['⌃', 'C'],
        section: 'actions',
        showInMenu: row?.pid != null,
        activeOn: () => this.selected?.pid != null,
        handler: () => {
          const pid = this.selected?.pid
          if (pid != null) void this.copy(String(pid))
        },
      },
      {
        id: 'pf-copy-cmd',
        key: 'c',
        modifiers: ['ctrl', 'shift'],
        label: t('actions.copyCommand'),
        hint: ['⌃', '⇧', 'C'],
        section: 'actions',
        showInMenu: !!row?.process?.commandLine,
        activeOn: () => !!this.selected?.process?.commandLine,
        handler: () => {
          const cmd = this.selected?.process?.commandLine
          if (cmd) void this.copy(cmd)
        },
      },
      {
        id: 'pf-open-dir',
        key: 'o',
        modifiers: ['ctrl'],
        label: t('actions.openDir'),
        hint: ['⌃', 'O'],
        section: 'actions',
        showInMenu: row?.pid != null,
        activeOn: () => this.selected?.pid != null,
        handler: () => {
          const pid = this.selected?.pid
          if (pid != null) void this.call('openDir', { pid })
        },
      },
      {
        id: 'pf-refresh',
        key: 'r',
        modifiers: ['ctrl'],
        label: t('actions.refresh'),
        hint: ['⌃', 'R'],
        section: 'actions',
        activeOn: () => idle(),
        handler: () => void this.load(),
      },
    ]
  }
}
