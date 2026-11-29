import type { ShellAction } from '@nuxyorg/core'
import { logCaughtError } from '@nuxyorg/core'
import { BaseExtensionController, setToolSearchPlaceholder } from '@nuxyorg/extension-sdk'
import type {
  FormatView,
  ListResult,
  MediaRef,
  MediaRowView,
  PairingResult,
  PreviewResult,
  SubtitleView,
  TabView,
} from './types.ts'
import { EXT_ID, invoke } from './utils/ipc.ts'
import {
  filterTabs,
  mergedFormatId,
  sortFormats,
  toggleMark,
  toggleSubtitle,
  splitSubtitleMarks,
  type FormatMarks,
} from './utils/view.ts'

/** The list refreshes this often while the tool is open (packets arrive in the background). */
export const REFRESH_MS = 2_000

export type Focus = 'tabs' | 'media'

const DOWNLOAD_MANAGER_ID = 'com.nuxy.download-manager'
const NO_MARKS: FormatMarks = { video: null, audio: [], subtitles: [] }

export interface BeaverViewState {
  query: string
  loaded: boolean
  error: string | null
  tabs: TabView[]
  paired: boolean
  keyId: string
  focus: Focus
  /**
   * ArrowDown moved focus from the omnibar into the panels (the omnibar is
   * disabled). False: no tab / row is highlighted (list focus rule).
   */
  listFocused: boolean
  tabIndex: number
  rowIndex: number
  /**
   * Format picker for one media row (after Enter on a stream): the formats,
   * then the subtitles; `formatIndex` runs over both.
   */
  formats: { ref: MediaRef; title: string; list: FormatView[]; subtitles: SubtitleView[] } | null
  formatsLoading: MediaRef | null
  formatIndex: number
  /** Formats and subtitles marked with Space, downloaded into one file. */
  marks: FormatMarks
  /** Fetched previews per row key; `null` = none available, absent = not asked yet. */
  previews: Record<string, PreviewResult | null | 'loading'>
  /** Format-list subtitle previews per `rowKey#subtitleKey`. */
  subtitlePreviews: Record<string, PreviewResult | null | 'loading'>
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
        listFocused: false,
        tabIndex: 0,
        rowIndex: 0,
        formats: null,
        formatsLoading: null,
        formatIndex: 0,
        marks: NO_MARKS,
        previews: {},
        subtitlePreviews: {},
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

  /** The subtitle under the cursor (the entries after the formats). */
  get selectedSubtitle(): SubtitleView | null {
    const f = this.state.formats
    if (!f) return null
    return f.subtitles[this.state.formatIndex - f.list.length] ?? null
  }

  /** Anything marked: Enter downloads the marks. */
  get hasMarks(): boolean {
    const m = this.state.marks
    return m.video !== null || m.audio.length > 0 || m.subtitles.length > 0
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

  previewOf(ref: MediaRef): PreviewResult | null | 'loading' | undefined {
    return this.state.previews[rowKey(ref)]
  }

  /** Asks the backend for the selected row's preview, once per row. */
  private loadPreview(): void {
    const ref = this.selectedRef
    const row = this.selectedRow
    if (!ref || !row?.preview) return
    const key = rowKey(ref)
    if (key in this.state.previews) return
    this.store.setState({ previews: { ...this.state.previews, [key]: 'loading' } })
    invoke<PreviewResult | null>('preview', ref)
      .catch(() => null)
      .then((res) => this.store.setState({ previews: { ...this.state.previews, [key]: res } }))
  }

  /** Preview of a subtitle of the open format list (by `SubtitleView.key`). */
  subtitlePreviewOf(key: string): PreviewResult | null | 'loading' | undefined {
    const f = this.state.formats
    return f ? this.state.subtitlePreviews[`${rowKey(f.ref)}#${key}`] : undefined
  }

  /** Asks the backend for the preview of the subtitle under the cursor, once each. */
  private loadSubtitlePreview(): void {
    const f = this.state.formats
    const sub = this.selectedSubtitle
    if (!f || !sub) return
    const id = `${rowKey(f.ref)}#${sub.key}`
    if (id in this.state.subtitlePreviews) return
    const set = (value: PreviewResult | null | 'loading') =>
      this.store.setState({ subtitlePreviews: { ...this.state.subtitlePreviews, [id]: value } })
    set('loading')
    invoke<PreviewResult | null>('subtitlePreview', { ...f.ref, key: sub.key })
      .catch(() => null)
      .then(set)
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
    this.loadPreview()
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
      this.store.setState({ formats: null, formatIndex: 0, marks: NO_MARKS })
    }
  }

  setQuery(query: string): void {
    if (query === this.state.query) return
    // Typing returns focus to the omnibar: nothing stays highlighted.
    this.setListFocused(false)
    this.store.setState({ query, tabIndex: 0, rowIndex: 0 })
    this.clampSelection()
    this.loadPreview()
    window.core?.shell?.refreshShellActions()
  }

  // ── Navigation ──────────────────────────────────────────────────────────────

  /** Move focus between the omnibar and the panels (tabs, media rows, formats). */
  private setListFocused(focused: boolean): void {
    if (focused === this.state.listFocused) return
    window.core?.shell?.controlOmniBar?.(focused ? 'hide' : 'show')
    this.store.setState({ listFocused: focused })
  }

  /** ↑↓: ↓ from the omnibar highlights the first entry, ↑ on it gives focus back. */
  move(delta: number): void {
    const s = this.state
    if (!s.formats && !s.listFocused) {
      if (delta > 0) this.setListFocused(true)
      window.core?.shell?.refreshShellActions()
      return
    }
    const top = s.formats ? false : s.focus === 'tabs' ? s.tabIndex <= 0 : s.rowIndex <= 0
    if (delta < 0 && top) {
      this.setListFocused(false)
      window.core?.shell?.refreshShellActions()
      return
    }
    if (s.formats) {
      const max = s.formats.list.length + s.formats.subtitles.length - 1
      this.store.setState({ formatIndex: Math.max(0, Math.min(max, s.formatIndex + delta)) })
      this.loadSubtitlePreview()
    } else if (s.focus === 'tabs') {
      const max = this.visibleTabs.length - 1
      this.store.setState({ tabIndex: Math.max(0, Math.min(max, s.tabIndex + delta)), rowIndex: 0 })
    } else {
      const max = (this.selectedTab?.rows.length ?? 0) - 1
      this.store.setState({ rowIndex: Math.max(0, Math.min(max, s.rowIndex + delta)) })
    }
    this.loadPreview()
    window.core?.shell?.refreshShellActions()
  }

  setFocus(focus: Focus): void {
    if (this.state.formats || focus === this.state.focus) return
    this.store.setState({ focus })
    window.core?.shell?.refreshShellActions()
  }

  closeFormats(): void {
    this.store.setState({ formats: null, formatIndex: 0, formatsLoading: null, marks: NO_MARKS })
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
      const res = await invoke<{
        title: string
        formats: FormatView[]
        subtitles?: SubtitleView[]
      }>('formats', ref)
      if (this.state.formatsLoading !== ref) return
      const sorted = sortFormats(res.formats)
      const best: FormatView = {
        formatId: '',
        ext: 'mp4',
        resolution: this.t.t('formats.best'),
        filesize: null,
        note: this.t.t('formats.bestNote'),
        best: true,
      }
      // The format list is a view of its own: focus leaves the omnibar.
      this.setListFocused(true)
      this.store.setState({
        formatsLoading: null,
        formats: {
          ref,
          title: res.title || row.title || this.selectedTab?.title || row.file,
          list: sorted.length ? [best, ...sorted] : [],
          subtitles: res.subtitles ?? [],
        },
        formatIndex: 0,
        marks: NO_MARKS,
      })
    } catch (err) {
      if (this.state.formatsLoading === ref) this.store.setState({ formatsLoading: null })
      this.fail(err, 'formats')
    }
    window.core?.shell?.refreshShellActions()
  }

  async download(
    ref: MediaRef,
    opts: {
      formatId?: string
      audioOnly?: boolean
      subtitleLangs?: string[]
      pageSubtitles?: string[]
      partLabels?: Record<string, string>
    }
  ): Promise<void> {
    const row = this.state.tabs
      .find((t) => t.id === ref.tabId)
      ?.rows.find((r) => r.id === ref.mediaId)
    if (!row) return
    const audioTrack = this.audioTrackOf(ref, row)
    this.store.setState({ starting: { ...this.state.starting, [rowKey(ref)]: true } })
    try {
      await invoke<{ jobId: string }>('download', { ...ref, ...opts, audioTrack })
      if (this.state.formats) this.closeFormats()
      // Progress lives in Download Manager: go there.
      window.core?.shell?.openTool?.(DOWNLOAD_MANAGER_ID)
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
    if (!f || (!format && !this.selectedSubtitle)) return
    const marks = this.state.marks
    // Marked formats win; else the format under the cursor; else (best, or a
    // subtitle under the cursor) yt-dlp's default.
    const formatId = mergedFormatId(marks) ?? (format && !format.best ? format.formatId : undefined)
    const { langs, page } = splitSubtitleMarks(marks.subtitles)
    await this.download(f.ref, {
      ...(formatId ? { formatId } : {}),
      ...(langs.length ? { subtitleLangs: langs } : {}),
      ...(page.length ? { pageSubtitles: page } : {}),
      ...(this.hasMarks ? { partLabels: this.partLabels() } : {}),
    })
  }

  /** Names of the marked formats and yt-dlp subtitles, for Download Manager's part rows. */
  private partLabels(): Record<string, string> {
    const f = this.state.formats
    const marks = this.state.marks
    const labels: Record<string, string> = {}
    if (!f) return labels
    for (const id of [marks.video, ...marks.audio]) {
      const format = f.list.find((x) => x.formatId === id)
      if (id && format) labels[id] = format.note || format.resolution || id
    }
    for (const sub of f.subtitles) {
      if (sub.source === 'ytdlp' && marks.subtitles.includes(sub.key)) labels[sub.lang] = sub.name
    }
    return labels
  }

  /** Space in the format list: mark one video, any audios and subtitles to merge. */
  toggleSelectedMark(): void {
    const f = this.state.formats
    if (!f) return
    const format = this.selectedFormat
    const subtitle = this.selectedSubtitle
    if (subtitle) {
      this.store.setState({ marks: toggleSubtitle(this.state.marks, subtitle.key) })
    } else if (format && !format.best) {
      this.store.setState({ marks: toggleMark(this.state.marks, format, f.list) })
    } else return
    window.core?.shell?.refreshShellActions()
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
    // Delete cancels: the omnibar would keep it, so focus moves to the question.
    window.core?.shell?.controlOmniBar?.('hide')
    this.store.setState({ confirmRepair: true })
    window.core?.shell?.refreshShellActions()
  }

  /** The re-pair question is gone: give the omnibar its focus back unless a list had it. */
  private endRepair(): void {
    this.store.setState({ confirmRepair: false })
    if (!this.state.listFocused) window.core?.shell?.controlOmniBar?.('show')
  }

  cancelRepair(): void {
    this.endRepair()
    window.core?.shell?.refreshShellActions()
  }

  async confirmRepair(): Promise<void> {
    this.endRepair()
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
    const focused = () => this.state.listFocused
    const onRow = () =>
      listing() && focused() && this.state.focus === 'media' && this.selectedRow !== null
    // Enter from the omnibar with text typed takes the first row of the first tab.
    const enterRow = () =>
      onRow() || (listing() && !focused() && !!this.state.query.trim() && this.selectedRow !== null)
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
      // ←→ only once ↓ left the omnibar, so they keep moving the caret otherwise.
      {
        id: 'beaver-focus-tabs',
        key: 'ArrowLeft',
        label: t('actions.switchPanel'),
        hint: '←→',
        activeOn: () => listing() && focused() && this.state.focus === 'media',
        handler: () => this.setFocus('tabs'),
      },
      {
        id: 'beaver-focus-media',
        key: 'ArrowRight',
        label: '',
        activeOn: () => listing() && focused() && this.state.focus === 'tabs',
        handler: () => this.setFocus('media'),
      },
      {
        id: 'beaver-download-format',
        key: 'Enter',
        label: this.hasMarks ? t('actions.downloadMarked') : t('actions.downloadFormat'),
        hint: '↵',
        activeOn: () =>
          picking() && (this.selectedFormat !== null || this.selectedSubtitle !== null),
        handler: () => void this.downloadSelectedFormat(),
      },
      {
        id: 'beaver-open',
        key: 'Enter',
        label: row?.direct ? t('actions.download') : t('actions.formats'),
        hint: '↵',
        activeOn: () => enterRow() && this.state.formatsLoading === null,
        handler: () => void this.openSelected(),
      },
      {
        id: 'beaver-open-tab',
        key: 'Enter',
        label: t('actions.openTab'),
        hint: '↵',
        activeOn: () =>
          listing() && focused() && this.state.focus === 'tabs' && this.selectedTab !== null,
        handler: () => this.setFocus('media'),
      },
      {
        id: 'beaver-mark',
        key: ' ',
        label: t('actions.mark'),
        hint: 'Space',
        activeOn: () =>
          picking() &&
          (this.selectedSubtitle !== null ||
            (this.selectedFormat !== null && !this.selectedFormat.best)),
        handler: () => this.toggleSelectedMark(),
      },
      {
        id: 'beaver-back',
        key: 'Backspace',
        label: t('actions.back'),
        hint: '⌫',
        activeOn: () => picking(),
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
