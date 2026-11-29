import type { ShellAction } from '@nuxyorg/core'
import { logCaughtError } from '@nuxyorg/core'
import { BaseExtensionController, setToolSearchPlaceholder } from '@nuxyorg/extension-sdk'
import { pairedKeyAction } from '../ui-default/src/hooks/paired-key-action.ts'
import type {
  ActionResult,
  CandidateId,
  CandidateItem,
  CandidatesReply,
  CandidateView,
  Entry,
  GapReason,
  Partition,
  PartitionsReply,
  Plan,
  ScanReply,
  ScanStatus,
} from './types.ts'
import { ageParts, formatBytes, reservedBytes, usedPct, usedShare } from './utils/format.ts'
import { EXT_ID, invoke } from './utils/ipc.ts'
import { DetailPanel } from '../shared/detail-panel.ts'

/** How often a running scan or probe run is polled. */
const POLL_MS = 400

export type View = 'home' | 'folder' | 'largest' | 'reclaimable' | 'items'

export type Row =
  | { kind: 'reclaimable'; key: string; name: string }
  | { kind: 'folder-link'; key: string; name: string; path: string }
  | { kind: 'partition'; key: string; name: string; partition: Partition }
  | { kind: 'entry'; key: string; name: string; entry: Entry }
  | { kind: 'candidate'; key: string; name: string; view: CandidateView }
  | { kind: 'item'; key: string; name: string; item: CandidateItem }

export interface PropRow {
  label: string
  value: string
}

export interface DiskUsageViewState {
  loaded: boolean
  view: View
  query: string
  partitions: PartitionsReply | null
  /** The folder being walked. */
  path: string | null
  /** Where the walk started: ← past it returns to the partitions. */
  root: string | null
  folder: ScanStatus | null
  largest: ScanStatus | null
  candidates: CandidatesReply | null
  /** The candidate whose items are shown. */
  itemsOf: CandidateId | null
  /** Selected index per list (`view:path`); shown only while `listFocused`. */
  selected: Record<string, number>
  /**
   * ArrowDown moved focus from the omnibar into the list (the omnibar is disabled).
   * False: no row is selected (list focus rule).
   */
  listFocused: boolean
  /** Key of the row an action runs on. */
  busyKey: string | null
  /** Right panel has keyboard focus: ↑↓ scroll it instead of moving the row. */
  detailFocused: boolean
  error: string | null
}

function parentOf(path: string): string {
  const i = path.lastIndexOf('/')
  return i <= 0 ? '/' : path.slice(0, i)
}

export class DiskUsageController extends BaseExtensionController<DiskUsageViewState> {
  private connected = false
  private timers = new Map<'folder' | 'largest' | 'candidates', ReturnType<typeof setTimeout>>()
  private gen = { folder: 0, largest: 0, candidates: 0 }
  /** After walking up, the child to select once the parent is listed. */
  private selectPath: string | null = null
  readonly detailPanel = new DetailPanel({
    isFocused: () => this.state.detailFocused,
    setFocused: (detailFocused) => this.store.setState({ detailFocused }),
    refresh: () => window.core?.shell?.refreshShellActions(),
  })

  constructor(onUpdate: () => void) {
    super(
      EXT_ID,
      {
        loaded: false,
        view: 'home',
        query: '',
        partitions: null,
        path: null,
        root: null,
        folder: null,
        largest: null,
        candidates: null,
        itemsOf: null,
        selected: {},
        listFocused: false,
        busyKey: null,
        detailFocused: false,
        error: null,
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
    // A running scan shows the omnibar spinner (Esc cancels it; no breadcrumb needed).
    let spinning = false
    const syncSpinner = () => {
      const scanning = this.scanning !== null
      if (scanning === spinning) return
      spinning = scanning
      window.core?.shell?.setOmniBarLoading?.(scanning)
    }
    this.cleanups.push(this.store.subscribe(syncSpinner))
    this.cleanups.push(() => {
      if (spinning) window.core?.shell?.setOmniBarLoading?.(false)
    })
    void this.loadHome()
  }

  disconnect(): void {
    if (!this.connected) return
    this.connected = false
    for (const timer of this.timers.values()) clearTimeout(timer)
    this.timers.clear()
    this.gen.folder++
    this.gen.largest++
    this.gen.candidates++
    void invoke('stop').catch((err) => logCaughtError(EXT_ID, err, 'stop'))
    this.detailPanel.destroy()
    this.cleanups.forEach((fn) => fn())
    this.cleanups = []
    this.t.destroy()
  }

  private refreshActions(): void {
    window.core?.shell?.refreshShellActions()
  }

  private fail(err: unknown, channel: string): void {
    logCaughtError(EXT_ID, err, channel)
    this.store.setState({ loaded: true, error: err instanceof Error ? err.message : String(err) })
  }

  // ── Loading ─────────────────────────────────────────────────────────────────

  private async loadHome(): Promise<void> {
    try {
      const partitions = await invoke<PartitionsReply>('partitions')
      if (!this.connected) return
      this.store.setState({ loaded: true, partitions, error: null })
    } catch (err) {
      this.fail(err, 'partitions')
    }
    void this.loadCandidates(false)
    this.refreshActions()
  }

  private schedule(kind: 'folder' | 'largest' | 'candidates', fn: () => void): void {
    clearTimeout(this.timers.get(kind))
    if (!this.connected) return
    this.timers.set(
      kind,
      setTimeout(() => {
        this.timers.delete(kind)
        fn()
      }, POLL_MS)
    )
  }

  private async loadCandidates(refresh: boolean): Promise<void> {
    const generation = ++this.gen.candidates
    try {
      const candidates = await invoke<CandidatesReply>(
        'candidates',
        refresh ? { refresh: true } : {}
      )
      if (generation !== this.gen.candidates || !this.connected) return
      this.store.setState({ candidates })
      this.refreshActions()
      if (candidates.running) this.schedule('candidates', () => void this.loadCandidates(false))
    } catch (err) {
      if (generation === this.gen.candidates) this.fail(err, 'candidates')
    }
  }

  private applyFolder(status: ScanStatus): void {
    this.store.setState({ folder: status, error: null })
    if (this.selectPath) {
      const at = this.rows.findIndex((r) => r.kind === 'entry' && r.entry.path === this.selectPath)
      if (at >= 0) {
        this.selectPath = null
        this.select(at)
      }
    }
    this.refreshActions()
  }

  async openFolder(path: string, opts: { root?: string; force?: boolean } = {}): Promise<void> {
    this.detailPanel.reset()
    const generation = ++this.gen.folder
    clearTimeout(this.timers.get('folder'))
    this.store.setState({
      view: 'folder',
      path,
      root: opts.root ?? this.state.root ?? path,
      query: '',
      largest: this.state.largest?.path === path ? this.state.largest : null,
      folder: this.state.folder?.path === path ? this.state.folder : null,
    })
    this.clearQuery()
    try {
      const reply = await invoke<ScanReply>('scan', opts.force ? { path, force: true } : { path })
      if (generation !== this.gen.folder) return
      this.applyFolder(reply.status)
      if (reply.jobId) this.pollFolder(reply.jobId, generation)
    } catch (err) {
      if (generation === this.gen.folder) this.fail(err, 'scan')
    }
  }

  private pollFolder(id: string, generation: number): void {
    this.schedule('folder', async () => {
      try {
        const status = await invoke<ScanStatus | null>('scanStatus', { id })
        if (generation !== this.gen.folder || !status) return
        this.applyFolder(status)
        if (status.state === 'running') this.pollFolder(id, generation)
      } catch (err) {
        logCaughtError(EXT_ID, err, 'scanStatus')
      }
    })
  }

  private async loadLargest(force: boolean): Promise<void> {
    const path = this.state.path
    if (!path) return
    if (!force && this.state.largest?.path === path) return
    const generation = ++this.gen.largest
    clearTimeout(this.timers.get('largest'))
    try {
      const reply = await invoke<ScanReply>('largest', { path })
      if (generation !== this.gen.largest) return
      this.store.setState({ largest: reply.status })
      this.refreshActions()
      if (reply.jobId) this.pollLargest(reply.jobId, generation)
    } catch (err) {
      if (generation === this.gen.largest) this.fail(err, 'largest')
    }
  }

  private pollLargest(id: string, generation: number): void {
    this.schedule('largest', async () => {
      try {
        const status = await invoke<ScanStatus | null>('scanStatus', { id })
        if (generation !== this.gen.largest || !status) return
        this.store.setState({ largest: status })
        this.refreshActions()
        if (status.state === 'running') this.pollLargest(id, generation)
      } catch (err) {
        logCaughtError(EXT_ID, err, 'scanStatus')
      }
    })
  }

  // ── Views and rows ──────────────────────────────────────────────────────────

  private clearQuery(): void {
    if (this.state.query) window.core?.shell?.controlOmniBar?.({ type: 'set', value: '' })
  }

  setQuery(query: string): void {
    if (query === this.state.query) return
    // Typing returns focus to the omnibar: nothing stays selected.
    this.setListFocused(false)
    this.store.setState({ query, selected: { ...this.state.selected, [this.listKey]: 0 } })
    this.refreshActions()
  }

  private setView(view: View, extra: Partial<DiskUsageViewState> = {}): void {
    this.detailPanel.reset()
    this.clearQuery()
    this.store.setState({ view, query: '', ...extra })
    this.refreshActions()
  }

  get listKey(): string {
    const s = this.state
    if (s.view === 'folder' || s.view === 'largest') return `${s.view}:${s.path ?? ''}`
    if (s.view === 'items') return `items:${s.itemsOf ?? ''}`
    return s.view
  }

  get home(): string {
    return this.state.partitions?.home ?? ''
  }

  get scanning(): ScanStatus | null {
    const s = this.state
    const status = s.view === 'largest' ? s.largest : s.view === 'folder' ? s.folder : null
    return status?.state === 'running' && status.id ? status : null
  }

  get candidateViews(): CandidateView[] {
    return this.state.candidates?.candidates ?? []
  }

  get itemsCandidate(): CandidateView | null {
    return this.candidateViews.find((v) => v.id === this.state.itemsOf) ?? null
  }

  private allRows(): Row[] {
    const s = this.state
    switch (s.view) {
      case 'home': {
        const rows: Row[] = [
          { kind: 'reclaimable', key: 'reclaimable', name: this.t.t('row.reclaimable') },
        ]
        if (this.home) {
          rows.push({
            kind: 'folder-link',
            key: 'home',
            name: this.tilde(this.home),
            path: this.home,
          })
        }
        for (const p of s.partitions?.partitions ?? []) {
          rows.push({ kind: 'partition', key: `part:${p.target}`, name: p.target, partition: p })
        }
        return rows
      }
      case 'folder':
      case 'largest': {
        const status = s.view === 'folder' ? s.folder : s.largest
        return (status?.entries ?? []).map((e) => ({
          kind: 'entry' as const,
          key: e.path,
          name: s.view === 'largest' ? this.tilde(e.path) : e.name,
          entry: e,
        }))
      }
      case 'reclaimable':
        return this.candidateViews.map((v) => ({
          kind: 'candidate' as const,
          key: `cand:${v.id}`,
          name: this.t.t(`candidate.${v.id}.title`),
          view: v,
        }))
      case 'items':
        return (this.itemsCandidate?.items ?? []).map((i) => ({
          kind: 'item' as const,
          key: `item:${i.id}`,
          name: i.label,
          item: i,
        }))
    }
  }

  get rows(): Row[] {
    const q = this.state.query.trim().toLocaleLowerCase()
    const rows = this.allRows()
    return q ? rows.filter((r) => r.name.toLocaleLowerCase().includes(q)) : rows
  }

  /** `-1` while the omnibar has focus (list focus rule). */
  get selectedIndex(): number {
    const n = this.rows.length
    if (!this.state.listFocused || n === 0) return -1
    return Math.max(0, Math.min(n - 1, this.state.selected[this.listKey] ?? 0))
  }

  /** The row Enter acts on: the selected one, or the first result of a typed filter. */
  get target(): Row | null {
    if (this.selected) return this.selected
    return this.state.query.trim() ? (this.rows[0] ?? null) : null
  }

  private setListFocused(focused: boolean): void {
    if (focused === this.state.listFocused) return
    window.core?.shell?.controlOmniBar(focused ? 'hide' : 'show')
    this.store.setState({ listFocused: focused })
  }

  get selected(): Row | null {
    return this.rows[this.selectedIndex] ?? null
  }

  private select(index: number): void {
    this.store.setState({ selected: { ...this.state.selected, [this.listKey]: index } })
  }

  /** ↑↓: ↓ from the omnibar selects the first row, ↑ on it gives focus back. */
  move(delta: number): void {
    const n = this.rows.length
    if (!this.state.listFocused) {
      if (delta <= 0 || n === 0) return
      this.detailPanel.reset()
      this.select(0)
      this.setListFocused(true)
      this.refreshActions()
      return
    }
    if (n === 0 || this.selectedIndex + delta < 0) {
      this.detailPanel.reset()
      this.setListFocused(false)
      this.refreshActions()
      return
    }
    const next = Math.min(n - 1, this.selectedIndex + delta)
    if (next === this.selectedIndex) return
    this.detailPanel.reset()
    this.select(next)
    this.refreshActions()
  }

  // ── Navigation ──────────────────────────────────────────────────────────────

  /** → / Enter. */
  open(): void {
    const row = this.target
    if (!row) return
    switch (row.kind) {
      case 'reclaimable':
        this.showReclaimable()
        return
      case 'folder-link':
        void this.openFolder(row.path, { root: row.path })
        return
      case 'partition':
        void this.openFolder(row.partition.target, { root: row.partition.target })
        return
      case 'entry':
        if (row.entry.isDir && this.state.view === 'folder') void this.openFolder(row.entry.path)
        return
      case 'candidate':
        if (row.view.perItem && row.view.items.length > 0)
          this.setView('items', { itemsOf: row.view.id })
        return
      case 'item':
        return
    }
  }

  canOpen(): boolean {
    const row = this.target
    if (!row) return false
    if (row.kind === 'entry') return row.entry.isDir && this.state.view === 'folder'
    if (row.kind === 'candidate') return row.view.perItem && row.view.items.length > 0
    return row.kind !== 'item'
  }

  setDetailEl(el: HTMLElement | null): void {
    this.detailPanel.setEl(el)
  }

  /** Backspace (empty query). */
  back(): void {
    const s = this.state
    if (s.view === 'items') {
      this.setView('reclaimable')
      return
    }
    if (s.view === 'largest' || s.view === 'reclaimable') {
      this.setView(s.path ? 'folder' : 'home')
      return
    }
    if (s.view === 'folder' && s.path) {
      if (s.path === s.root || s.path === '/') {
        this.gen.folder++
        void invoke('cancel', { id: s.folder?.id }).catch(() => {})
        this.setView('home', { path: null, root: null, folder: null, largest: null })
        return
      }
      this.selectPath = s.path
      void this.openFolder(parentOf(s.path))
    }
  }

  /** Omnibar breadcrumb of the sub-view past the tool name (Largest files, Reclaimable › Trash). */
  viewBreadcrumb(): string[] {
    const { view, itemsOf } = this.state
    const t = this.t.t
    if (view === 'largest') return [t('view.largest')]
    if (view === 'reclaimable') return [t('view.reclaimable')]
    if (view === 'items') {
      return [t('view.reclaimable'), ...(itemsOf ? [t(`candidate.${itemsOf}.title`)] : [])]
    }
    return []
  }

  canGoBack(): boolean {
    return this.state.view !== 'home'
  }

  showReclaimable(): void {
    this.setView('reclaimable')
    void this.loadCandidates(false)
  }

  /** Ctrl+K → Show largest files: under the open folder. */
  showLargest(): void {
    this.setView('largest')
    void this.loadLargest(false)
  }

  cancelScan(): void {
    const status = this.scanning
    if (!status?.id) return
    void invoke('cancel', { id: status.id }).catch((err) => logCaughtError(EXT_ID, err, 'cancel'))
  }

  rescan(): void {
    const s = this.state
    if (s.view === 'folder' && s.path) void this.openFolder(s.path, { force: true })
    else if (s.view === 'largest') void this.loadLargest(true)
    else if (s.view === 'reclaimable' || s.view === 'items') void this.loadCandidates(true)
    else void this.loadHome()
  }

  // ── Actions ─────────────────────────────────────────────────────────────────

  /** The path behind the selected row (Ctrl+C, Ctrl+O). */
  get selectedPath(): { path: string; isDir: boolean } | null {
    const row = this.selected
    if (!row) return null
    if (row.kind === 'entry') return { path: row.entry.path, isDir: row.entry.isDir }
    if (row.kind === 'folder-link') return { path: row.path, isDir: true }
    if (row.kind === 'partition') return { path: row.partition.target, isDir: true }
    if (row.kind === 'item' && row.item.path) return { path: row.item.path, isDir: false }
    return null
  }

  canDelete(alt = false): boolean {
    if (this.state.busyKey) return false
    const row = this.selected
    if (!row) return false
    if (alt) return row.kind === 'candidate' && !!row.view.altPlan
    if (row.kind === 'entry') return !row.entry.blocked
    if (row.kind === 'candidate') return !!row.view.plan && row.view.plan.kind !== 'info'
    if (row.kind === 'item') return !!row.item.path && !!this.itemsCandidate?.plan
    return false
  }

  async remove(alt = false): Promise<void> {
    const row = this.selected
    if (!row || !this.canDelete(alt)) return
    this.store.setState({ busyKey: row.key })
    this.refreshActions()
    let result: ActionResult
    try {
      if (row.kind === 'entry')
        result = await invoke<ActionResult>('trash', { path: row.entry.path })
      else if (row.kind === 'candidate') {
        result = await invoke<ActionResult>(
          'cleanup',
          alt ? { id: row.view.id, alt: true } : { id: row.view.id }
        )
      } else if (row.kind === 'item' && this.state.itemsOf) {
        result = await invoke<ActionResult>('cleanup', {
          id: this.state.itemsOf,
          items: [row.item.id],
        })
      } else return
    } catch (err) {
      logCaughtError(EXT_ID, err, 'remove')
      result = { outcome: 'failed', message: err instanceof Error ? err.message : String(err) }
    } finally {
      this.store.setState({ busyKey: null })
    }
    if (result.outcome === 'done') this.dropRow(row)
    const ok = result.outcome === 'done'
    window.UI?.toast?.(this.outcomeText(result), ok ? undefined : { type: 'error' })
    this.refreshActions()
  }

  /** The row is gone: drop it now instead of waiting for a rescan. */
  private dropRow(row: Row): void {
    const s = this.state
    if (row.kind === 'entry') {
      const drop = (st: ScanStatus | null) =>
        st && {
          ...st,
          entries: st.entries.filter((e) => e.path !== row.entry.path),
          total:
            st.total === null || row.entry.bytes === null || st.path === row.entry.path
              ? st.total
              : st.total - row.entry.bytes,
        }
      this.store.setState({ folder: drop(s.folder), largest: drop(s.largest) })
    } else if (s.candidates && (row.kind === 'candidate' || row.kind === 'item')) {
      // A whole candidate stays until it is probed again: a tool's clean-up may leave some.
      const candidates = s.candidates.candidates.flatMap((v) => {
        if (row.kind === 'candidate' || v.id !== s.itemsOf) return [v]
        const items = v.items.filter((i) => i.id !== row.item.id)
        return items.length ? [{ ...v, items, bytes: Math.max(0, v.bytes - row.item.bytes) }] : []
      })
      this.store.setState({ candidates: { ...s.candidates, candidates, running: true } })
      if (s.view === 'items' && !candidates.some((v) => v.id === s.itemsOf))
        this.setView('reclaimable')
      this.schedule('candidates', () => void this.loadCandidates(false))
    }
  }

  private async copy(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text)
      window.UI?.toast?.(this.t.t('actions.copied'))
    } catch (err) {
      logCaughtError(EXT_ID, err, 'clipboard.writeText')
    }
  }

  // ── Text ────────────────────────────────────────────────────────────────────

  tilde(path: string): string {
    const home = this.home
    if (!home) return path
    if (path === home) return '~'
    return path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path
  }

  age(ms: number | null | undefined): string {
    if (ms === null || ms === undefined) return ''
    const { n, unit } = ageParts(ms, Date.now())
    return this.t.t(`age.${unit}`, { n })
  }

  outcomeText(r: ActionResult): string {
    const t = this.t.t
    switch (r.outcome) {
      case 'blocked':
        return r.reason ? t(`blocked.${r.reason}`) : t('outcome.blocked')
      case 'missing':
        return t('required', { program: r.missing?.program ?? '?', pkg: r.missing?.pkg ?? '?' })
      case 'failed':
        return t('outcome.failed', { message: r.message ?? '' })
      default:
        return t(`outcome.${r.outcome}`)
    }
  }

  /** Top section label for home / reclaimable / items (folder paths sit in the left footer). */
  get headerText(): string {
    const t = this.t.t
    const s = this.state
    if (s.view === 'home') {
      const total = s.candidates?.totalBytes ?? 0
      return total > 0
        ? t('header.reclaimable', { size: formatBytes(total) })
        : t('header.partitions')
    }
    if (s.view === 'reclaimable' || s.view === 'items') {
      const name = s.view === 'items' && s.itemsOf ? ` › ${t(`candidate.${s.itemsOf}.title`)}` : ''
      const total = s.candidates?.totalBytes ?? 0
      return `${t('view.reclaimable')}${name} · ${t('header.canFree', { size: formatBytes(total) })}`
    }
    return ''
  }

  /** Path · size for the folder / largest left-panel footer. */
  listFooterTitle(): string {
    const s = this.state
    if (s.view !== 'folder' && s.view !== 'largest') return ''
    const status = s.view === 'folder' ? s.folder : s.largest
    const path = this.tilde(s.path ?? '')
    const label = s.view === 'largest' ? `${this.t.t('view.largest')} · ${path}` : path
    if (!status) return label
    if (s.view === 'folder' && status.total !== null)
      return `${label} · ${formatBytes(status.total)}`
    return label
  }

  /** Live reading / scanning line for the left-panel footer. */
  scanProgressText(): string {
    const status = this.scanning
    if (!status) return ''
    const t = this.t.t
    return status.current
      ? t('header.reading', { path: this.tilde(status.current) })
      : t('header.scanning')
  }

  /** Path/size + live progress lines for the bottom of the left list panel. */
  listFooterLines(): string[] {
    const title = this.listFooterTitle()
    if (!title) return []
    const progress = this.scanProgressText()
    return progress ? [title, progress] : [title]
  }

  /** Notices above the list: a missing scanner, failed/cancelled scan, df ≠ du. */
  get notices(): Array<{ variant: 'warning' | 'info' | 'error'; text: string }> {
    const t = this.t.t
    const s = this.state
    const out: Array<{ variant: 'warning' | 'info' | 'error'; text: string }> = []
    if (s.error) out.push({ variant: 'error', text: s.error })
    if (s.view === 'home' && s.partitions?.missing) {
      const m = s.partitions.missing
      out.push({ variant: 'warning', text: t('required', { program: m.program, pkg: m.pkg }) })
    }
    const status = s.view === 'folder' ? s.folder : s.view === 'largest' ? s.largest : null
    if (status) {
      if (status.missing) {
        out.push({
          variant: 'warning',
          text: t('required', { program: status.missing.program, pkg: status.missing.pkg }),
        })
      }
      if (status.state === 'failed')
        out.push({ variant: 'error', text: t('scan.failed', { error: status.error ?? '' }) })
      if (status.state === 'cancelled') out.push({ variant: 'info', text: t('scan.cancelled') })
      if (status.gap) {
        out.push({
          variant: 'info',
          text: [
            t('gap.title', {
              used: formatBytes(status.gap.usedBytes),
              scanned: formatBytes(status.gap.scannedBytes),
              gap: formatBytes(status.gap.gapBytes),
            }),
            ...status.gap.reasons.map((r) => this.gapReason(r)),
          ].join(' '),
        })
      }
    }
    return out
  }

  /** Scan age / lower-bound lines for the footer of the right detail panel. */
  scanDetailNotes(): string[] {
    const t = this.t.t
    const s = this.state
    const status = s.view === 'folder' ? s.folder : s.view === 'largest' ? s.largest : null
    if (!status) return []
    const lines: string[] = []
    if (status.cachedAt) lines.push(t('header.scanned', { age: this.age(status.cachedAt) }))
    if (status.partial) lines.push(t('scan.partial'))
    return lines
  }

  private gapReason(r: GapReason): string {
    const t = this.t.t
    switch (r.kind) {
      case 'snapshots':
        return r.count !== null ? t('gap.snapshotsCount', { count: r.count }) : t('gap.snapshots')
      case 'deleted-open': {
        const who = r.files.map((f) => `${f.command} (${f.pid})`).join(', ')
        return t('gap.deletedOpen', { size: formatBytes(r.bytes), who })
      }
      case 'reserved':
        return t('gap.reserved', { size: formatBytes(r.bytes) })
      case 'shared':
        return t('gap.shared', { mounts: r.mounts.join(', ') })
      case 'unreadable':
        return t('gap.unreadable')
    }
  }

  get emptyText(): string {
    const t = this.t.t
    const s = this.state
    if (s.query.trim()) return t('empty.noMatch', { query: s.query.trim() })
    if (s.view === 'reclaimable')
      return s.candidates?.running ? t('empty.probing') : t('empty.nothingToFree')
    if (s.view === 'largest') return this.scanning ? t('header.scanning') : t('empty.noLargeFiles')
    if (s.view === 'folder') return this.scanning ? t('header.scanning') : t('empty.folder')
    return t('empty.none')
  }

  rowTitle(row: Row): string {
    const t = this.t.t
    switch (row.kind) {
      case 'reclaimable': {
        const total = this.state.candidates?.totalBytes ?? 0
        return total > 0 ? t('row.reclaimableSize', { size: formatBytes(total) }) : row.name
      }
      case 'partition':
        return row.partition.target
      default:
        return row.name
    }
  }

  rowSize(row: Row): string {
    switch (row.kind) {
      case 'partition':
        return formatBytes(row.partition.avail)
      case 'entry':
        return row.entry.bytes === null ? '—' : formatBytes(row.entry.bytes)
      case 'candidate':
        return row.view.bytes > 0 ? formatBytes(row.view.bytes) : ''
      case 'item':
        return formatBytes(row.item.bytes)
      default:
        return ''
    }
  }

  rowMeta(row: Row): string {
    const t = this.t.t
    switch (row.kind) {
      case 'reclaimable':
        return this.state.candidates?.running ? t('row.probing') : t('row.reclaimableHint')
      case 'folder-link':
        return t('row.homeHint')
      case 'partition': {
        const p = row.partition
        return t('row.partition', {
          used: formatBytes(p.used),
          size: formatBytes(p.size),
          pct: usedPct(p),
          fstype: p.fstype,
        })
      }
      case 'entry': {
        const e = row.entry
        const parent = this.state.view === 'folder' ? this.state.folder?.total : null
        const parts = [
          parent != null && e.bytes != null ? `${((e.bytes / parent) * 100).toFixed(1)} %` : null,
          e.mtimeMs ? this.age(e.mtimeMs) : null,
          e.blocked ? t(`blocked.${e.blocked}`) : null,
        ]
        return parts.filter((x): x is string => !!x).join(' · ')
      }
      case 'candidate':
        return this.candidateLine(row.view)
      case 'item':
        return [
          row.item.path ? this.tilde(row.item.path) : null,
          this.age(row.item.mtimeMs) || null,
        ]
          .filter((x): x is string => !!x)
          .join(' · ')
    }
  }

  private candidateLine(v: CandidateView): string {
    const t = this.t.t
    if (v.error) return t(`candidateError.${v.error}`)
    if (v.missing) return t('required', { program: v.missing.program, pkg: v.missing.pkg })
    return this.candidateWhat(v)
  }

  /** The description, with byte counts in the details (`allBytes`) formatted. */
  private candidateWhat(v: CandidateView): string {
    const vars: Record<string, string | number> = {}
    for (const [k, x] of Object.entries(v.detail ?? {})) {
      vars[k] = k.endsWith('Bytes') && typeof x === 'number' ? formatBytes(x) : x
    }
    return this.t.t(`candidate.${v.id}.what`, vars)
  }

  partitionShare(p: Partition): number {
    return usedShare(p)
  }

  /**
   * Hold-Del command for the details panel. One path stays on one line; many
   * paths become `gio trash --` plus a list so nothing is clipped.
   */
  private planRows(label: string, plan: Plan): PropRow[] {
    if (plan.kind === 'trash' && plan.paths.length > 1) {
      return [
        { label, value: 'gio trash --' },
        ...plan.paths.map((p) => ({ label: '', value: this.tilde(p) })),
      ]
    }
    return [{ label, value: plan.display }]
  }

  detailRows(row: Row): PropRow[] {
    const t = this.t.t
    switch (row.kind) {
      case 'partition': {
        const p = row.partition
        const rows = [
          { label: t('detail.mount'), value: p.target },
          { label: t('detail.device'), value: p.source },
          { label: t('detail.fstype'), value: p.fstype },
          { label: t('detail.size'), value: formatBytes(p.size) },
          {
            label: t('detail.used'),
            value: `${formatBytes(p.used)} (${usedPct(p)} %)`,
          },
          { label: t('detail.free'), value: formatBytes(p.avail) },
        ]
        const reserved = reservedBytes(p)
        if (reserved > 0) {
          rows.push({
            label: t('detail.reserved'),
            value: t('detail.reservedValue', { size: formatBytes(reserved) }),
          })
        }
        if (p.sharedWith.length)
          rows.push({ label: t('detail.sharedWith'), value: p.sharedWith.join(', ') })
        return rows
      }
      case 'entry': {
        const e = row.entry
        const rows = [
          { label: t('detail.path'), value: e.path },
          {
            label: t('detail.size'),
            value: e.bytes === null ? '—' : formatBytes(e.bytes),
          },
          { label: t('detail.type'), value: e.isDir ? t('detail.folder') : t('detail.file') },
        ]
        if (e.mtimeMs) rows.push({ label: t('detail.modified'), value: this.age(e.mtimeMs) })
        rows.push(
          e.blocked
            ? { label: t('detail.protected'), value: t(`blocked.${e.blocked}`) }
            : { label: t('detail.trash'), value: `gio trash -- ${e.path}` }
        )
        return rows
      }
      case 'candidate': {
        const v = row.view
        const rows: PropRow[] = [
          { label: t('detail.what'), value: this.candidateWhat(v) },
          { label: t('detail.cost'), value: t(`candidate.${v.id}.cost`) },
        ]
        if (v.bytes > 0) rows.push({ label: t('detail.size'), value: formatBytes(v.bytes) })
        if (v.plan) {
          rows.push(
            ...this.planRows(
              v.plan.kind === 'info' ? t('detail.howTo') : t('detail.command'),
              v.plan
            )
          )
        }
        if (v.altPlan) rows.push(...this.planRows(t('detail.altCommand'), v.altPlan))
        if (v.plan?.kind === 'command' && v.plan.elevated)
          rows.push({ label: '', value: t('detail.elevated') })
        if (v.missing) {
          rows.push({
            label: t('detail.required'),
            value: `${v.missing.program} (${v.missing.pkg})`,
          })
        }
        if (v.error) rows.push({ label: t('detail.error'), value: t(`candidateError.${v.error}`) })
        if (v.perItem && v.items.length)
          rows.push({ label: t('detail.items'), value: String(v.items.length) })
        return rows
      }
      case 'item': {
        const i = row.item
        const rows = [{ label: t('detail.size'), value: formatBytes(i.bytes) }]
        if (i.path) rows.unshift({ label: t('detail.path'), value: i.path })
        if (i.mtimeMs) rows.push({ label: t('detail.modified'), value: this.age(i.mtimeMs) })
        return rows
      }
      case 'folder-link':
        return [{ label: t('detail.path'), value: row.path }]
      case 'reclaimable':
        return this.candidateViews
          .filter((v) => v.bytes > 0)
          .map((v) => ({ label: t(`candidate.${v.id}.title`), value: formatBytes(v.bytes) }))
    }
  }

  // ── Shell actions ───────────────────────────────────────────────────────────

  getKeyActions(): ShellAction[] {
    const t = this.t.t
    const row = this.selected
    const deleteLabel =
      row?.kind === 'candidate'
        ? row.view.plan?.kind === 'command' && row.view.plan.elevated
          ? t('actions.cleanupAdmin')
          : t('actions.cleanup')
        : t('actions.trash')
    const inFolder = () => this.state.view === 'folder' && !!this.state.path
    return [
      pairedKeyAction({
        id: 'du-nav',
        label: t('actions.navigate'),
        allowRepeat: true,
        activeOn: () => this.rows.length > 0 && !this.state.detailFocused,
        negative: () => this.move(-1),
        positive: () => this.move(1),
      }),
      {
        id: 'du-open',
        key: 'Enter',
        label: t('actions.open'),
        hint: '↵',
        activeOn: () => this.canOpen(),
        handler: () => this.open(),
      },
      {
        id: 'du-back-backspace',
        key: 'Backspace',
        label: t('actions.back'),
        hint: '⌫',
        activeOn: () => this.canGoBack() && this.state.query === '',
        handler: () => this.back(),
      },
      {
        id: 'du-show-largest',
        label: t('actions.showLargest'),
        section: 'actions',
        showInMenu: inFolder(),
        activeOn: inFolder,
        handler: () => this.showLargest(),
      },
      {
        // On the partitions list the top row already opens Reclaimable.
        id: 'du-show-reclaimable',
        label: t('actions.showReclaimable'),
        section: 'actions',
        showInMenu: inFolder(),
        activeOn: inFolder,
        handler: () => this.showReclaimable(),
      },
      {
        id: 'du-delete',
        key: 'Delete',
        label: deleteLabel,
        hint: 'Del',
        trigger: 'hold',
        activeOn: () => this.canDelete(),
        handler: () => void this.remove(false),
      },
      {
        id: 'du-delete-alt',
        key: 'Delete',
        modifiers: ['shift'],
        label: t('actions.cleanupAll'),
        hint: ['⇧', 'Del'],
        trigger: 'hold',
        section: 'actions',
        showInMenu: row?.kind === 'candidate' && !!row.view.altPlan,
        activeOn: () => this.canDelete(true),
        handler: () => void this.remove(true),
      },
      ...this.detailPanel.actions(
        'du',
        {
          scroll: t('actions.scrollDetail'),
          focus: t('actions.focusDetail'),
          back: t('actions.focusList'),
          breadcrumb: [...this.viewBreadcrumb(), row?.name ?? ''],
        },
        { focusable: true, enterFocuses: false }
      ),
      {
        id: 'du-cancel',
        key: 'Escape',
        label: t('actions.cancelScan'),
        breadcrumb: this.viewBreadcrumb(),
        hint: 'Esc',
        activeOn: () => this.scanning !== null,
        handler: () => this.cancelScan(),
      },
      {
        // Reclaimable / Items / Largest are sub-views: Esc steps back instead of closing.
        id: 'du-escape-back',
        key: 'Escape',
        label: '',
        breadcrumb: this.viewBreadcrumb(),
        activeOn: () =>
          this.scanning === null &&
          !this.state.detailFocused &&
          (['reclaimable', 'items', 'largest'] as View[]).includes(this.state.view),
        handler: () => this.back(),
      },
      {
        id: 'du-reveal',
        key: 'o',
        modifiers: ['ctrl'],
        label: t('actions.reveal'),
        hint: ['⌃', 'O'],
        section: 'actions',
        showInMenu: this.selectedPath !== null,
        activeOn: () => this.selectedPath !== null,
        handler: () => {
          const p = this.selectedPath
          if (p) void invoke('reveal', p).catch((err) => logCaughtError(EXT_ID, err, 'reveal'))
        },
      },
      {
        id: 'du-copy',
        key: 'c',
        modifiers: ['ctrl'],
        label: t('actions.copyPath'),
        hint: ['⌃', 'C'],
        section: 'actions',
        showInMenu: this.selectedPath !== null,
        activeOn: () => this.selectedPath !== null,
        handler: () => {
          const p = this.selectedPath
          if (p) void this.copy(p.path)
        },
      },
      {
        id: 'du-rescan',
        key: 'r',
        modifiers: ['ctrl'],
        label: t('actions.rescan'),
        hint: ['⌃', 'R'],
        section: 'actions',
        showInMenu: true,
        activeOn: () => this.state.busyKey === null,
        handler: () => this.rescan(),
      },
    ]
  }
}
