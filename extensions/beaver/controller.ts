import type { ShellAction } from '@nuxyorg/core'
import { logCaughtError } from '@nuxyorg/core'
import { BaseExtensionController, setToolSearchPlaceholder } from '@nuxyorg/extension-sdk'
import type {
  FormatView,
  ListResult,
  MediaRef,
  MediaRowView,
  PairingResult,
  TabView,
} from './types.ts'
import { EXT_ID, invoke } from './utils/ipc.ts'
import { filterTabs, sortFormats } from './utils/view.ts'

/** The list refreshes this often while the tool is open (packets arrive in the background). */
export const REFRESH_MS = 2_000

export type Focus = 'tabs' | 'media'

export interface BeaverViewState {
  query: string
  loaded: boolean
  error: string | null
  tabs: TabView[]
  paired: boolean
  keyId: string
  focus: Focus
  tabIndex: number
  rowIndex: number
  /** Format picker for one media row (after Enter on a stream). */
  formats: { ref: MediaRef; title: string; list: FormatView[] } | null
  formatsLoading: MediaRef | null
  formatIndex: number
  /** Chosen audio track per row key (`tabId:mediaId`); -1 = none. */
  audioTrack: Record<string, number>
  /** Re-pair asked, waiting for Enter (confirm) or Delete (cancel). */
  confirmRepair: boolean
  /** Rows whose download was just started (shown until the list says so too). */
  starting: Record<string, boolean>
}

const rowKey = (ref: MediaRef) => `${ref.tabId}:${ref.mediaId}`

export class BeaverController extends BaseExtensionController<BeaverViewState> {
  private refreshTimer: ReturnType<typeof setInterval> | null = null
  private generation = 0

  constructor(onUpdate: () => void) {
    super(
      EXT_ID,
      {
        query: '',
        loaded: false,
        error: null,
        tabs: [],
        paired: false,
        keyId: '',
        focus: 'media',
        tabIndex: 0,
        rowIndex: 0,
        formats: null,
        formatsLoading: null,
        formatIndex: 0,
        audioTrack: {},
        confirmRepair: false,
        starting: {},
      },
      onUpdate
    )
  }

  syncSearchPlaceholder(): void {
    setToolSearchPlaceholder(this.t.t, 'search.placeholder')
  }

  connect(): void {
    this.syncSearchPlaceholder()
    window.core?.shell?.registerShellActions(() => this.getKeyActions())
    this.cleanups.push(() => window.core?.shell?.registerShellActions(null))
    this.refreshTimer = setInterval(() => void this.load(), REFRESH_MS)
    void this.load()
  }

  disconnect(): void {
    if (this.refreshTimer) clearInterval(this.refreshTimer)
    this.refreshTimer = null
    this.generation++
    this.cleanups.forEach((fn) => fn())
    this.cleanups = []
    this.t.destroy()
  }

  // ── Derived ─────────────────────────────────────────────────────────────────

  get visibleTabs(): TabView[] {
    return filterTabs(this.state.tabs, this.state.query)
  }

  get selectedTab(): TabView | null {
    const tabs = this.visibleTabs
    return tabs[Math.min(this.state.tabIndex, tabs.length - 1)] ?? null
  }

  get selectedRow(): MediaRowView | null {
    const tab = this.selectedTab
    if (!tab) return null
    return tab.rows[Math.min(this.state.rowIndex, tab.rows.length - 1)] ?? null
  }

  get selectedRef(): MediaRef | null {
    const tab = this.selectedTab
    const row = this.selectedRow
    return tab && row ? { tabId: tab.id, mediaId: row.id } : null
  }

  get selectedFormat(): FormatView | null {
    return this.state.formats?.list[this.state.formatIndex] ?? null
  }

  /** Audio track index used for a row: the chosen one, else the first (C9). */
  audioTrackOf(ref: MediaRef, row: MediaRowView): number {
    const chosen = this.state.audioTrack[rowKey(ref)]
    if (chosen !== undefined) return chosen
    return row.audioTracks.length > 0 || row.hasSeparateAudio ? 0 : -1
  }

  audioTrackLabel(ref: MediaRef, row: MediaRowView): string | null {
    const i = this.audioTrackOf(ref, row)
    if (i < 0) return row.audioTracks.length ? this.t.t('audio.none') : null
    return row.audioTracks[i] ?? (row.hasSeparateAudio ? this.t.t('audio.separate') : null)
  }

  isStarting(ref: MediaRef): boolean {
    return !!this.state.starting[rowKey(ref)]
  }

  // ── Loading ─────────────────────────────────────────────────────────────────

  private apply(res: ListResult): void {
    this.store.setState({
      tabs: res.tabs,
      paired: res.paired,
      keyId: res.keyId,
      loaded: true,
      error: null,
    })
    this.clampSelection()
    window.core?.shell?.refreshShellActions()
  }

  async load(): Promise<void> {
    const generation = ++this.generation
    try {
      const res = await invoke<ListResult>('list')
      if (generation !== this.generation) return
      this.apply(res)
    } catch (err) {
      if (generation !== this.generation) return
      this.store.setState({ loaded: true, error: err instanceof Error ? err.message : String(err) })
    }
  }

  private clampSelection(): void {
    const tabs = this.visibleTabs
    const tabIndex = Math.max(0, Math.min(this.state.tabIndex, tabs.length - 1))
    const rows = tabs[tabIndex]?.rows.length ?? 0
    const rowIndex = Math.max(0, Math.min(this.state.rowIndex, rows - 1))
    if (tabIndex !== this.state.tabIndex || rowIndex !== this.state.rowIndex) {
      this.store.setState({ tabIndex, rowIndex })
    }
    // The row of an open format picker disappeared (tab closed, expired, removed).
    const f = this.state.formats ?? null
    if (
      f &&
      !this.state.tabs.some(
        (t) => t.id === f.ref.tabId && t.rows.some((r) => r.id === f.ref.mediaId)
      )
    ) {
      this.store.setState({ formats: null, formatIndex: 0 })
    }
  }

  setQuery(query: string): void {
    if (query === this.state.query) return
    this.store.setState({ query, tabIndex: 0, rowIndex: 0 })
    this.clampSelection()
    window.core?.shell?.refreshShellActions()
  }

  // ── Navigation ──────────────────────────────────────────────────────────────

  move(delta: number): void {
    const s = this.state
    if (s.formats) {
      const max = s.formats.list.length - 1
      this.store.setState({ formatIndex: Math.max(0, Math.min(max, s.formatIndex + delta)) })
    } else if (s.focus === 'tabs') {
      const max = this.visibleTabs.length - 1
      this.store.setState({ tabIndex: Math.max(0, Math.min(max, s.tabIndex + delta)), rowIndex: 0 })
    } else {
      const max = (this.selectedTab?.rows.length ?? 0) - 1
      this.store.setState({ rowIndex: Math.max(0, Math.min(max, s.rowIndex + delta)) })
    }
    window.core?.shell?.refreshShellActions()
  }

  setFocus(focus: Focus): void {
    if (this.state.formats || focus === this.state.focus) return
    this.store.setState({ focus })
    window.core?.shell?.refreshShellActions()
  }

  closeFormats(): void {
    this.store.setState({ formats: null, formatIndex: 0, formatsLoading: null })
    window.core?.shell?.refreshShellActions()
  }

  // ── Actions ─────────────────────────────────────────────────────────────────

  private fail(err: unknown, channel: string): void {
    logCaughtError(EXT_ID, err, channel)
    window.UI?.toast?.(err instanceof Error ? err.message : String(err), { type: 'error' })
  }

  /** Enter on a media row: direct files download at once, streams show their formats. */
  async openSelected(): Promise<void> {
    const ref = this.selectedRef
    const row = this.selectedRow
    if (!ref || !row) return
    if (row.direct) return this.download(ref, {})
    this.store.setState({ formatsLoading: ref, formats: null, formatIndex: 0 })
    window.core?.shell?.refreshShellActions()
    try {
      const res = await invoke<{ title: string; formats: FormatView[] }>('formats', ref)
      if (this.state.formatsLoading !== ref) return
      this.store.setState({
        formatsLoading: null,
        formats: { ref, title: res.title || row.title, list: sortFormats(res.formats) },
        formatIndex: 0,
      })
    } catch (err) {
      if (this.state.formatsLoading === ref) this.store.setState({ formatsLoading: null })
      this.fail(err, 'formats')
    }
    window.core?.shell?.refreshShellActions()
  }

  async download(ref: MediaRef, opts: { formatId?: string; audioOnly?: boolean }): Promise<void> {
    const row = this.state.tabs
      .find((t) => t.id === ref.tabId)
      ?.rows.find((r) => r.id === ref.mediaId)
    if (!row) return
    const audioTrack = this.audioTrackOf(ref, row)
    this.store.setState({ starting: { ...this.state.starting, [rowKey(ref)]: true } })
    try {
      await invoke<{ jobId: string }>('download', { ...ref, ...opts, audioTrack })
      window.UI?.toast?.(this.t.t('toast.started'), { type: 'success' })
      if (this.state.formats) this.closeFormats()
      void this.load()
    } catch (err) {
      const starting = { ...this.state.starting }
      delete starting[rowKey(ref)]
      this.store.setState({ starting })
      this.fail(err, 'download')
    }
  }

  async downloadSelectedFormat(): Promise<void> {
    const f = this.state.formats
    const format = this.selectedFormat
    if (!f || !format) return
    await this.download(f.ref, { formatId: format.formatId })
  }

  async downloadAudioOnly(): Promise<void> {
    const ref = this.state.formats?.ref ?? this.selectedRef
    if (ref) await this.download(ref, { audioOnly: true })
  }

  cycleAudioTrack(): void {
    const ref = this.selectedRef
    const row = this.selectedRow
    if (!ref || !row || row.audioTracks.length === 0) return
    const current = this.audioTrackOf(ref, row)
    // 0 … n-1, then -1 (no separate audio), then back to 0.
    const next = current + 1 >= row.audioTracks.length ? -1 : current + 1
    this.store.setState({ audioTrack: { ...this.state.audioTrack, [rowKey(ref)]: next } })
    window.core?.shell?.refreshShellActions()
  }

  async removeSelected(): Promise<void> {
    const ref = this.selectedRef
    if (!ref) return
    try {
      this.apply(await invoke<ListResult>('remove', ref))
    } catch (err) {
      this.fail(err, 'remove')
    }
  }

  private async copy(text: string, toastKey: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text)
      window.UI?.toast?.(this.t.t(toastKey), { type: 'success' })
    } catch (err) {
      this.fail(err, 'clipboard.writeText')
    }
  }

  async copyPairingCode(): Promise<void> {
    try {
      const res = await invoke<PairingResult>('pairing', { reveal: true })
      if (res.code) await this.copy(res.code, 'toast.codeCopied')
    } catch (err) {
      this.fail(err, 'pairing')
    }
  }

  async copyMediaUrl(): Promise<void> {
    const ref = this.selectedRef
    if (!ref) return
    try {
      const { url } = await invoke<{ url: string }>('mediaUrl', ref)
      await this.copy(url, 'toast.urlCopied')
    } catch (err) {
      this.fail(err, 'mediaUrl')
    }
  }

  askRepair(): void {
    this.store.setState({ confirmRepair: true })
    window.core?.shell?.refreshShellActions()
  }

  cancelRepair(): void {
    this.store.setState({ confirmRepair: false })
    window.core?.shell?.refreshShellActions()
  }

  async confirmRepair(): Promise<void> {
    this.store.setState({ confirmRepair: false })
    try {
      const res = await invoke<PairingResult>('repair')
      this.store.setState({ keyId: res.keyId, paired: res.paired })
      window.UI?.toast?.(this.t.t('toast.repaired'), { type: 'success' })
    } catch (err) {
      this.fail(err, 'repair')
    }
    window.core?.shell?.refreshShellActions()
  }

  // ── Shell actions ───────────────────────────────────────────────────────────

  getKeyActions(): ShellAction[] {
    const t = this.t.t
    const s = this.state
    const confirming = () => this.state.confirmRepair
    const picking = () => !this.state.confirmRepair && this.state.formats !== null
    const listing = () => !this.state.confirmRepair && this.state.formats === null
    const onRow = () => listing() && this.state.focus === 'media' && this.selectedRow !== null
    const row = this.selectedRow
    const ref = this.selectedRef
    const trackLabel = ref && row ? this.audioTrackLabel(ref, row) : null

    return [
      // A pending re-pair wins Enter / Delete over every list action.
      {
        id: 'beaver-repair-confirm',
        key: 'Enter',
        label: t('actions.repairConfirm'),
        hint: '↵',
        activeOn: confirming,
        handler: () => void this.confirmRepair(),
      },
      {
        id: 'beaver-repair-cancel',
        key: 'Delete',
        label: t('actions.repairCancel'),
        hint: 'Del',
        activeOn: confirming,
        handler: () => this.cancelRepair(),
      },
      {
        id: 'beaver-up',
        key: 'ArrowUp',
        label: t('actions.navigate'),
        hint: '↑↓',
        allowRepeat: true,
        activeOn: () => !confirming(),
        handler: () => this.move(-1),
      },
      {
        id: 'beaver-down',
        key: 'ArrowDown',
        label: '',
        allowRepeat: true,
        activeOn: () => !confirming(),
        handler: () => this.move(1),
      },
      // ←→ only while the omnibar is empty, so they keep moving the caret otherwise.
      {
        id: 'beaver-focus-tabs',
        key: 'ArrowLeft',
        label: t('actions.switchPanel'),
        hint: '←→',
        activeOn: () => listing() && !this.state.query && this.state.focus === 'media',
        handler: () => this.setFocus('tabs'),
      },
      {
        id: 'beaver-focus-media',
        key: 'ArrowRight',
        label: '',
        activeOn: () => listing() && !this.state.query && this.state.focus === 'tabs',
        handler: () => this.setFocus('media'),
      },
      {
        id: 'beaver-download-format',
        key: 'Enter',
        label: t('actions.downloadFormat'),
        hint: '↵',
        activeOn: () => picking() && this.selectedFormat !== null,
        handler: () => void this.downloadSelectedFormat(),
      },
      {
        id: 'beaver-open',
        key: 'Enter',
        label: row?.direct ? t('actions.download') : t('actions.formats'),
        hint: '↵',
        activeOn: () => onRow() && this.state.formatsLoading === null,
        handler: () => void this.openSelected(),
      },
      {
        id: 'beaver-open-tab',
        key: 'Enter',
        label: t('actions.openTab'),
        hint: '↵',
        activeOn: () => listing() && this.state.focus === 'tabs' && this.selectedTab !== null,
        handler: () => this.setFocus('media'),
      },
      {
        id: 'beaver-back',
        key: 'Backspace',
        label: t('actions.back'),
        hint: '⌫',
        activeOn: () => picking() && !this.state.query,
        handler: () => this.closeFormats(),
      },
      {
        id: 'beaver-audio-only',
        key: 'Enter',
        modifiers: ['shift'],
        label: t('actions.audioOnly'),
        hint: ['⇧', '↵'],
        section: 'actions',
        showInMenu: !!row || !!s.formats,
        activeOn: () => onRow() || picking(),
        handler: () => void this.downloadAudioOnly(),
      },
      {
        id: 'beaver-audio-track',
        key: 't',
        modifiers: ['ctrl'],
        label: trackLabel
          ? t('actions.audioTrackValue', { track: trackLabel })
          : t('actions.audioTrack'),
        section: 'actions',
        showInMenu: !!row && row.audioTracks.length > 0,
        activeOn: () => onRow() && (this.selectedRow?.audioTracks.length ?? 0) > 0,
        handler: () => this.cycleAudioTrack(),
      },
      {
        id: 'beaver-copy-url',
        key: 'c',
        modifiers: ['ctrl', 'shift'],
        label: t('actions.copyUrl'),
        section: 'actions',
        showInMenu: !!row,
        activeOn: () => listing() && this.selectedRow !== null,
        handler: () => void this.copyMediaUrl(),
      },
      {
        id: 'beaver-remove',
        key: 'Delete',
        label: t('actions.remove'),
        hint: 'Del',
        section: 'actions',
        showInMenu: !!row,
        activeOn: onRow,
        menuActiveOn: () => listing() && this.selectedRow !== null,
        handler: () => void this.removeSelected(),
      },
      {
        id: 'beaver-copy-code',
        key: 'c',
        modifiers: ['ctrl'],
        label: t('actions.copyCode'),
        section: 'pairing',
        showInMenu: true,
        // Ctrl+C keeps copying omnibar text while something is typed.
        activeOn: () => !confirming() && !this.state.query,
        handler: () => void this.copyPairingCode(),
      },
      {
        id: 'beaver-repair',
        key: 'r',
        modifiers: ['ctrl'],
        label: t('actions.repair'),
        section: 'pairing',
        showInMenu: true,
        activeOn: () => !confirming(),
        handler: () => this.askRepair(),
      },
    ]
  }
}
