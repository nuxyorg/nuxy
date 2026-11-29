import { setToolSearchPlaceholder, BaseExtensionController } from '@nuxyorg/extension-sdk'
import type { DeeplinkSource, ShellAction } from '@nuxyorg/core'
import { logCaughtError, removeToken, setToken, valueToken } from '@nuxyorg/core'
import { pairedKeyAction } from '../ui-default/src/hooks/paired-key-action.ts'
import { invoke } from './utils/ipc.ts'
import { parseAddDeeplinkItems } from './utils/parse-deeplink.ts'
import { needsConfirmation, parseConfirmMode } from './utils/confirm.ts'
import { orderLinked } from './utils/linked.ts'
import { isVideoItem } from './utils/preview-clip.ts'
import {
  ADD_SPEC,
  cycleOption,
  formRows,
  parseAddQuery,
  type AddDefaults,
  type AddDraft,
  type FormRow,
} from './utils/add-form.ts'
import type { DownloadItem, PendingDownload } from './types.ts'
import type { LinkInfo } from './utils/link-probe.ts'
import type { MediaPreview } from './utils/link-service.ts'
import { linkNotes, type LinkNote, type LinkProbeState } from './utils/link-notes.ts'

const EXT_ID = 'com.nuxy.download-manager'
const POLL_INTERVAL_MS = 1000
/** A preview clip is requested once the selection rests this long (cutting one runs ffmpeg). */
const CLIP_SETTLE_MS = 400
/** A link is probed once the search bar rests this long (typing a url probes nothing). */
const PROBE_SETTLE_MS = 400
/** Free space is measured once the folder choice rests this long. */
const SPACE_SETTLE_MS = 250

/** Until the backend answers `addDefaults`: one curl connection into the default folder. */
const FALLBACK_DEFAULTS: AddDefaults = {
  engine: 'curl',
  connections: 8,
  dir: '~/Downloads',
  aria2: false,
  folders: [],
}

export interface DownloadManagerState {
  items: DownloadItem[]
  query: string
  selectedIndex: number
  multiSelectMode: boolean
  checkedIds: Set<string>
  /** Downloads opened by a deeplink, waiting for Enter (confirm) or Delete (discard). */
  pending: PendingDownload[]
  /** Preview clip urls by download id; null when the download has none. */
  clips: Record<string, string | null>
  /** What the new-download form starts from (null until loaded). */
  addDefaults: AddDefaults | null
  /** Active row of the new-download form; -1 while the search bar has focus. */
  formRow: number
  /** Form row whose input has the keyboard (Enter on the folder or file name row). */
  editingRow: 'dir' | 'name' | null
  /** Last row stepped with ←→ or a chevron, and which way (the stepper slides that way). */
  lastStep: { row: FormRow; direction: 1 | -1 } | null
  /** Headers of the form's link (see `utils/link-probe.ts`); null without a form. */
  linkProbe: (LinkProbeState & { url: string }) | null
  /** Media facts and thumbnail of the form's link, for videos, audio and pictures. */
  linkMedia: { url: string; status: 'loading' | 'ready'; preview: MediaPreview | null } | null
  /** Free bytes where the form's folder is; `bytes` null while unknown. */
  freeSpace: { dir: string; bytes: number | null } | null
}

export class DownloadManagerController extends BaseExtensionController<DownloadManagerState> {
  private pollTimer: ReturnType<typeof setInterval> | null = null
  private lastAppliedDeeplinkPath: string | null = null
  private clipTimer: ReturnType<typeof setTimeout> | null = null
  private clipTargetId: string | null = null
  private requestedClips = new Set<string>()
  private probeTimer: ReturnType<typeof setTimeout> | null = null
  private spaceTimer: ReturnType<typeof setTimeout> | null = null

  constructor(onUpdate: () => void) {
    super(
      EXT_ID,
      {
        items: [],
        query: '',
        selectedIndex: -1,
        multiSelectMode: false,
        checkedIds: new Set(),
        pending: [],
        clips: {},
        addDefaults: null,
        formRow: -1,
        editingRow: null,
        lastStep: null,
        linkProbe: null,
        linkMedia: null,
        freeSpace: null,
      },
      onUpdate
    )
  }

  /**
   * What the form starts from: the backend defaults, with one connection when the
   * probe found that the server cannot send parts (aria2 would gain nothing).
   */
  get formDefaults(): AddDefaults {
    const base = this.state.addDefaults ?? FALLBACK_DEFAULTS
    const info = this.linkInfo
    return info && !info.resumable ? { ...base, engine: 'curl' } : base
  }

  /** The download a link in the search bar describes (the new-download form), or null. */
  get draft(): AddDraft | null {
    return parseAddQuery(this.state.query, this.formDefaults)
  }

  /** Probed headers of the form's link, once known. */
  get linkInfo(): LinkInfo | null {
    const probe = this.state.linkProbe
    return probe?.status === 'ready' ? probe.info : null
  }

  /** File name the download gets without a typed one: the server's, else the url's. */
  get suggestedFileName(): string | null {
    return this.linkInfo?.fileName ?? null
  }

  /** What the form points out about the link (errors first). */
  get linkNotes(): LinkNote[] {
    const space = this.state.freeSpace
    const draft = this.draft
    const free = space && draft && space.dir === draft.dir ? space.bytes : null
    return linkNotes(this.state.linkProbe, free)
  }

  /** Starts, or drops, the probe of the form's link and the free-space check. */
  private syncLink(): void {
    const draft = parseAddQuery(this.state.query, this.state.addDefaults ?? FALLBACK_DEFAULTS)
    const url = draft?.url ?? null
    if (url !== (this.state.linkProbe?.url ?? null)) {
      if (this.probeTimer !== null) clearTimeout(this.probeTimer)
      this.probeTimer = null
      this.store.setState({
        linkProbe: url ? { url, status: 'loading', info: null, error: null } : null,
        linkMedia: null,
      })
      if (url) {
        this.probeTimer = setTimeout(() => {
          this.probeTimer = null
          void this.probeLink(url)
        }, PROBE_SETTLE_MS)
      }
    }
    const dir = draft?.dir ?? null
    if (dir !== (this.state.freeSpace?.dir ?? null)) {
      if (this.spaceTimer !== null) clearTimeout(this.spaceTimer)
      this.spaceTimer = null
      this.store.setState({ freeSpace: dir ? { dir, bytes: null } : null })
      if (dir) {
        this.spaceTimer = setTimeout(() => {
          this.spaceTimer = null
          void this.measureFreeSpace(dir)
        }, SPACE_SETTLE_MS)
      }
    }
  }

  private async probeLink(url: string): Promise<void> {
    let info: LinkInfo | null = null
    let error: string | null = null
    try {
      info = await invoke<LinkInfo>('probeLink', { url })
    } catch (err) {
      error = err instanceof Error ? err.message : String(err)
    }
    // A newer link replaced this one meanwhile.
    if (this.state.linkProbe?.url !== url) return
    this.store.setState({
      linkProbe: { url, status: info ? 'ready' : 'failed', info, error },
    })
    window.core?.shell?.refreshShellActions()
    if (info && (info.kind === 'video' || info.kind === 'audio' || info.kind === 'image')) {
      void this.loadLinkMedia(url)
    }
  }

  private async loadLinkMedia(url: string): Promise<void> {
    this.store.setState({ linkMedia: { url, status: 'loading', preview: null } })
    const preview = await invoke<MediaPreview>('probeMedia', { url }).catch((err) => {
      logCaughtError(EXT_ID, err, 'probeMedia')
      return null
    })
    if (this.state.linkProbe?.url !== url) return
    this.store.setState({ linkMedia: { url, status: 'ready', preview } })
  }

  private async measureFreeSpace(dir: string): Promise<void> {
    const bytes = await invoke<number | null>('freeSpace', { dir }).catch(() => null)
    if (this.state.freeSpace?.dir !== dir) return
    this.store.setState({ freeSpace: { dir, bytes } })
  }

  /** The form row ←→ acts on, or null while the search bar has focus. */
  get activeFormRow(): FormRow | null {
    const draft = this.draft
    if (!draft || this.state.formRow < 0) return null
    const rows = formRows(draft)
    return rows[Math.min(this.state.formRow, rows.length - 1)] ?? null
  }

  get filteredItems(): DownloadItem[] {
    // The form replaces the list while the search bar holds a link.
    if (this.draft) return []
    const q = this.state.query.trim().toLowerCase()
    const items = q
      ? this.state.items.filter((item) => item.fileName.toLowerCase().includes(q))
      : this.state.items
    return orderLinked(items)
  }

  setQuery(query: string): void {
    if (query === this.state.query) return
    const keepRow = parseAddQuery(query, this.state.addDefaults ?? FALLBACK_DEFAULTS) !== null
    this.store.setState({ query, selectedIndex: -1, formRow: keepRow ? this.state.formRow : -1 })
    this.syncLink()
    window.core?.shell?.refreshShellActions()
    this.scheduleClip()
  }

  /** The item the details panel shows (the first one while nothing is selected). */
  get detailsItem(): DownloadItem | null {
    return this.filteredItems[Math.max(0, this.state.selectedIndex)] ?? null
  }

  /** Url of the item's loaded preview clip, or null. */
  clipUrl(item: DownloadItem): string | null {
    return this.state.clips[item.id] ?? null
  }

  /** Requests the details item's preview clip after the selection settles. */
  private scheduleClip(): void {
    const item = this.detailsItem
    const wanted =
      item && item.status === 'completed' && isVideoItem(item) && !this.requestedClips.has(item.id)
        ? item.id
        : null
    if (wanted !== null && wanted === this.clipTargetId && this.clipTimer !== null) return
    if (this.clipTimer !== null) clearTimeout(this.clipTimer)
    this.clipTimer = null
    this.clipTargetId = wanted
    if (wanted === null) return
    this.clipTimer = setTimeout(() => {
      this.clipTimer = null
      this.clipTargetId = null
      void this.loadClip(wanted)
    }, CLIP_SETTLE_MS)
  }

  private async loadClip(id: string): Promise<void> {
    this.requestedClips.add(id)
    const url = await invoke<string | null>('previewClip', { id }).catch((err) => {
      logCaughtError(EXT_ID, err, 'previewClip')
      return null
    })
    this.store.setState({ clips: { ...this.state.clips, [id]: url } })
  }

  connect(): void {
    this.syncSearchPlaceholder()
    void this.refresh()
    void this.loadAddDefaults()
    this.pollTimer = setInterval(() => void this.refresh(), POLL_INTERVAL_MS)
    this.bindActions()
  }

  disconnect(): void {
    if (this.probeTimer !== null) clearTimeout(this.probeTimer)
    if (this.spaceTimer !== null) clearTimeout(this.spaceTimer)
    this.probeTimer = null
    this.spaceTimer = null
    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer)
      this.pollTimer = null
    }
    if (this.clipTimer !== null) {
      clearTimeout(this.clipTimer)
      this.clipTimer = null
      this.clipTargetId = null
    }
    this.cleanups.forEach((fn) => fn())
    this.cleanups = []
    window.core?.shell?.registerShellActions(null)
    this.t.destroy()
  }

  syncSearchPlaceholder(): void {
    setToolSearchPlaceholder(this.t.t, 'search.placeholder')
  }

  setSelectedIndex(index: number | ((prev: number) => number)): void {
    const prev = this.state.selectedIndex
    const next = typeof index === 'function' ? index(prev) : index
    this.store.setState({ selectedIndex: next })
    window.core?.shell?.refreshShellActions()
    this.scheduleClip()
  }

  toggleCheck(id: string): void {
    const next = new Set(this.state.checkedIds)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    this.store.setState({ checkedIds: next })
    window.core?.shell?.refreshShellActions()
  }

  setMultiSelectMode(val: boolean): void {
    const items = this.filteredItems
    const selectedIndex =
      val && this.state.selectedIndex < 0 && items.length > 0 ? 0 : this.state.selectedIndex
    this.store.setState({
      multiSelectMode: val,
      checkedIds: val ? this.state.checkedIds : new Set(),
      selectedIndex,
    })
    window.core?.shell?.refreshShellActions()
  }

  selectAll(): void {
    const ids = new Set(this.filteredItems.map((item) => item.id))
    this.store.setState({ checkedIds: ids })
    window.core?.shell?.refreshShellActions()
  }

  enterMultiSelectAndSelectAll(): void {
    const items = this.filteredItems
    if (items.length === 0) return
    const selectedIndex = this.state.selectedIndex < 0 ? 0 : this.state.selectedIndex
    this.store.setState({
      multiSelectMode: true,
      selectedIndex,
      checkedIds: new Set(items.map((item) => item.id)),
    })
    window.core?.shell?.refreshShellActions()
  }

  handleSpace(): void {
    const items = this.filteredItems
    if (items.length === 0) return

    const { multiSelectMode, selectedIndex } = this.state
    const index = selectedIndex < 0 ? 0 : selectedIndex
    const item = items[index]
    if (!item) return

    if (!multiSelectMode) {
      this.store.setState({
        multiSelectMode: true,
        selectedIndex: index,
        checkedIds: new Set([item.id]),
      })
      window.core?.shell?.refreshShellActions()
      return
    }

    this.toggleCheck(item.id)
  }

  async refresh(): Promise<void> {
    const items = await invoke<DownloadItem[]>('list').catch((err) => {
      logCaughtError(EXT_ID, err, 'list')
      return null
    })
    if (!items) return

    const next: Partial<DownloadManagerState> = { items }
    if (items.length === 0) {
      next.multiSelectMode = false
      next.checkedIds = new Set()
      next.selectedIndex = -1
    }
    this.store.setState(next)
    window.core?.shell?.refreshShellActions()
    this.scheduleClip()
  }

  async loadAddDefaults(): Promise<void> {
    const addDefaults = await invoke<AddDefaults>('addDefaults').catch((err) => {
      logCaughtError(EXT_ID, err, 'addDefaults')
      return null
    })
    if (!addDefaults) return
    this.store.setState({ addDefaults })
    this.syncLink()
    window.core?.shell?.refreshShellActions()
  }

  private setOmniBar(value: string): void {
    window.core?.shell?.controlOmniBar?.({ type: 'set', value })
  }

  private moveFormRow(step: 1 | -1): void {
    const draft = this.draft
    if (!draft) return
    const last = formRows(draft).length - 1
    const current = Math.min(this.state.formRow, last)
    const next = Math.max(-1, Math.min(last, current + step))
    if (current < 0 && next >= 0) window.core?.shell?.controlOmniBar?.('hide')
    if (current >= 0 && next < 0) window.core?.shell?.controlOmniBar?.('show')
    this.store.setState({ formRow: next, editingRow: null })
    window.core?.shell?.refreshShellActions()
  }

  /** Moves the keyboard to form row `index` (a click on the row). */
  selectFormRow(index: number): void {
    if (!this.draft || index < 0) return
    if (this.state.formRow < 0) window.core?.shell?.controlOmniBar?.('hide')
    this.store.setState({ formRow: index, editingRow: null })
    window.core?.shell?.refreshShellActions()
  }

  private cycleFormOption(step: 1 | -1): void {
    const row = this.activeFormRow
    if (row) this.stepRow(row, step)
  }

  /** Steps `row`'s choice (←→, or the stepper's chevrons). */
  stepRow(row: FormRow, step: 1 | -1): void {
    this.store.setState({ lastStep: { row, direction: step } })
    const next = cycleOption(this.state.query, row, step, this.formDefaults)
    if (next !== this.state.query) this.setOmniBar(next)
  }

  /** Enter on the folder or file name row: its input takes the keyboard. */
  editActiveRow(): void {
    const row = this.activeFormRow
    if (row !== 'dir' && row !== 'name') return
    this.store.setState({ editingRow: row })
  }

  /**
   * Writes an edited folder or file name into the search bar (an empty one goes back
   * to the default) and gives the keyboard back to the form.
   */
  commitField(row: 'dir' | 'name', value: string): void {
    const clean = value.trim().replace(/"/g, '')
    const query = clean
      ? setToken(this.state.query, valueToken(row, clean), ADD_SPEC)
      : removeToken(this.state.query, row, ADD_SPEC)
    this.store.setState({ editingRow: null })
    if (query !== this.state.query) {
      this.setQuery(query)
      this.setOmniBar(query)
    }
    window.core?.shell?.refreshShellActions()
  }

  /** Escape in the input: the value stays as it was. */
  cancelEdit(): void {
    if (this.state.editingRow === null) return
    this.store.setState({ editingRow: null })
    window.core?.shell?.refreshShellActions()
  }

  /** Starts the form's download and empties the search bar (back to the list). */
  async startDraft(): Promise<void> {
    const draft = this.draft
    if (!draft) return
    const fileName = draft.fileName ?? this.suggestedFileName
    const size = this.linkInfo?.size ?? null
    await invoke<DownloadItem>('add', {
      url: draft.url,
      ...(fileName ? { fileName } : {}),
      ...(size ? { totalBytes: size } : {}),
      dir: draft.dir,
      engine: draft.engine,
      ...(draft.engine === 'aria2' ? { connections: draft.connections } : {}),
    })
      .then(() => {
        if (this.state.formRow >= 0) window.core?.shell?.controlOmniBar?.('show')
        this.store.setState({ formRow: -1, editingRow: null })
        this.setOmniBar('')
      })
      .catch((err: unknown) => {
        logCaughtError(EXT_ID, err, 'add')
        window.UI?.toast?.(err instanceof Error ? err.message : String(err), { type: 'error' })
      })
    await this.refresh()
    void this.loadAddDefaults()
  }

  async addUrl(url: string, fileName?: string): Promise<DownloadItem> {
    const item = await invoke<DownloadItem>('add', { url, fileName })
    await this.refresh()
    return item
  }

  async pause(id: string): Promise<void> {
    await invoke('pause', { id })
    await this.refresh()
  }

  async resume(id: string): Promise<void> {
    await invoke('resume', { id })
    await this.refresh()
  }

  async cancel(id: string): Promise<void> {
    await invoke('cancel', { id })
    await this.refresh()
  }

  async remove(id: string): Promise<void> {
    await invoke('remove', { id })
    await this.refresh()
  }

  /** Every listed item linked with `item` (itself included); just `[item]` outside a group. */
  linkedWith(item: DownloadItem): DownloadItem[] {
    const g = item.group
    if (!g) return [item]
    return this.state.items.filter(
      (i) => i.group?.id === g.id && i.source?.extensionId === item.source?.extensionId
    )
  }

  /** Removes `item`, or its whole group (cancelled first by the backend if still running). */
  private async removeItem(item: DownloadItem): Promise<void> {
    if (item.group) {
      await invoke('removeGroup', { id: item.id })
      await this.refresh()
      return
    }
    if (item.status === 'downloading' || item.status === 'paused' || item.status === 'queued') {
      await this.cancel(item.id)
    }
    await this.remove(item.id)
  }

  /**
   * Handles the `nuxy://download-manager/add?url=...` deeplink (or its batch
   * form `add?urls=...&fileNames=...`, see `parseAddDeeplinkItems`). `path` is the
   * deeplink path+query suffix forwarded verbatim as `committedQuery`
   * (e.g. "add?url=https%3A%2F%2F..."), `source` its origin. Depending on the
   * `confirmDeeplinks` setting the download starts right away or waits in
   * `pending` for the user (an unknown source or unreadable setting waits).
   * Returns whether the path matched; a no-op for any other path shape, and
   * idempotent for the same path so callers can safely retry on every
   * `updated()` cycle without double-queuing the same download.
   */
  async applyDeeplinkPath(path: string, source?: DeeplinkSource | null): Promise<boolean> {
    const items = parseAddDeeplinkItems(path)
    if (!items) return false
    if (this.lastAppliedDeeplinkPath === path) return true

    this.lastAppliedDeeplinkPath = path
    const mode = await invoke<string>('getConfirmMode')
      .then(parseConfirmMode)
      .catch(() => 'always' as const)
    if (needsConfirmation(mode, source)) {
      const entries: PendingDownload[] = items.map((it) =>
        it.fileName ? { url: it.url, fileName: it.fileName } : { url: it.url }
      )
      // Enter / Delete answer the prompt: focus leaves the omnibar (which keeps Delete).
      if (this.state.pending.length === 0) window.core?.shell?.controlOmniBar?.('hide')
      this.store.setState({ pending: [...this.state.pending, ...entries] })
      window.core?.shell?.refreshShellActions()
      return true
    }
    for (const it of items) await this.addUrl(it.url, it.fileName)
    return true
  }

  /** Clears idempotency so the next `applyDeeplinkPath` can run even for the same path. */
  forgetAppliedDeeplink(): void {
    this.lastAppliedDeeplinkPath = null
  }

  /** Starts every held download (Enter while something is pending). */
  async confirmPending(): Promise<void> {
    const pending = this.state.pending
    if (pending.length === 0) return
    this.endPending()
    for (const entry of pending) {
      await this.addUrl(entry.url, entry.fileName).catch((err) =>
        logCaughtError(EXT_ID, err, 'add')
      )
    }
  }

  /** Drops every held download without starting it (Delete while something is pending). */
  discardPending(): void {
    if (this.state.pending.length === 0) return
    this.endPending()
  }

  /** The held-downloads prompt is answered: the omnibar gets focus back unless a list had it. */
  private endPending(): void {
    this.store.setState({ pending: [] })
    if (this.state.selectedIndex < 0 && this.state.formRow < 0) {
      window.core?.shell?.controlOmniBar?.('show')
    }
    window.core?.shell?.refreshShellActions()
  }

  async openFile(id: string): Promise<void> {
    await invoke('openFile', { id })
  }

  async openFolder(id: string): Promise<void> {
    await invoke('openFolder', { id })
  }

  async handleRemove(): Promise<void> {
    const { selectedIndex } = this.state
    const filteredItems = this.filteredItems
    const selected = selectedIndex >= 0 ? filteredItems[selectedIndex] : null
    if (!selected) return

    const remainingCount = filteredItems.length - this.linkedWith(selected).length
    await this.removeItem(selected)

    if (remainingCount === 0) {
      this.store.setState({ selectedIndex: -1, multiSelectMode: false, checkedIds: new Set() })
      window.core?.shell?.controlOmniBar?.('show')
      window.core?.shell?.refreshShellActions()
      return
    }

    this.setSelectedIndex((prev) => Math.min(prev, remainingCount - 1))
  }

  async handleRemoveSelected(): Promise<void> {
    const { items, checkedIds } = this.state
    const ids = items.filter((item) => checkedIds.has(item.id)).map((item) => item.id)
    if (ids.length === 0) return

    const doneGroups = new Set<string>()
    for (const id of ids) {
      const item = items.find((i) => i.id === id)
      if (!item) continue
      if (item.group) {
        if (doneGroups.has(item.group.id)) continue
        doneGroups.add(item.group.id)
      }
      await this.removeItem(item)
    }

    const remainingCount = this.filteredItems.length
    this.store.setState({ multiSelectMode: false, checkedIds: new Set() })

    if (remainingCount === 0) {
      this.store.setState({ selectedIndex: -1 })
      window.core?.shell?.controlOmniBar?.('show')
      window.core?.shell?.refreshShellActions()
      return
    }

    this.setSelectedIndex((prev) => Math.min(prev, remainingCount - 1))
  }

  getKeyActions(): ShellAction[] {
    return this.buildActions()
  }

  private bindActions(): void {
    window.core?.shell?.registerShellActions(() => this.buildActions())
    this.cleanups.push(() => {
      window.core?.shell?.registerShellActions(null)
    })
  }

  /**
   * Single source of truth for both the footer (actions with a `hint`) and
   * the Ctrl+K palette (actions with `showInMenu: true`). The two are
   * mutually exclusive per action: the footer only has room for the
   * frequent, single-item operations — anything that doesn't fit there
   * (bulk multi-select operations) is Ctrl+K-only, with its key binding
   * still live in the background.
   */
  private buildActions(): ShellAction[] {
    const t = this.t.t
    const { selectedIndex, multiSelectMode, checkedIds } = this.state
    const items = this.filteredItems
    const selected = selectedIndex >= 0 ? items[selectedIndex] : null
    const isFailed = selected?.status === 'failed'

    const enterLabel = isFailed
      ? t('actions.retry')
      : selected?.status === 'downloading'
        ? t('actions.pause')
        : selected?.status === 'paused'
          ? t('actions.resume')
          : t('actions.openFile')

    const spaceLabel = t('actions.checkToggle')

    const canOpenFolder =
      !multiSelectMode &&
      !!selected &&
      selected.status !== 'failed' &&
      selected.status !== 'downloading' &&
      selected.status !== 'paused'

    // Removing one item of a linked download removes all of it: say so.
    const linkedCount = selected?.group ? this.linkedWith(selected).length : 1
    const deleteLabel =
      linkedCount > 1
        ? t('actions.removeGroupFromList', { count: linkedCount }, linkedCount)
        : t('actions.removeFromList')

    const pendingCount = this.state.pending.length
    const draft = this.draft

    return [
      // The new-download form (a link in the search bar) comes first: Enter starts it.
      {
        id: 'dm-add-start',
        key: 'Enter',
        label: draft
          ? t(draft.engine === 'aria2' ? 'add.startParts' : 'add.start', {
              count: draft.connections,
            })
          : t('add.start'),
        hint: '↵',
        activeOn: () =>
          this.draft !== null && this.activeFormRow !== 'dir' && this.activeFormRow !== 'name',
        handler: () => void this.startDraft(),
      },
      {
        id: 'dm-add-edit',
        key: 'Enter',
        label: t('add.edit'),
        hint: '↵',
        activeOn: () => this.activeFormRow === 'dir' || this.activeFormRow === 'name',
        handler: () => this.editActiveRow(),
      },
      {
        id: 'dm-add-start-any',
        key: 'Enter',
        modifiers: ['ctrl'],
        label: t('add.start'),
        hint: ['⌃', '↵'],
        activeOn: () =>
          this.draft !== null && (this.activeFormRow === 'dir' || this.activeFormRow === 'name'),
        handler: () => void this.startDraft(),
      },
      // Held deeplink downloads come first so Enter / Delete act on them
      // before any list action bound to the same key.
      {
        id: 'dm-confirm-pending',
        key: 'Enter',
        label: t('actions.confirmPending', { count: pendingCount }, pendingCount),
        hint: '↵',
        section: 'actions',
        showInMenu: pendingCount > 0,
        activeOn: () => this.state.pending.length > 0,
        handler: () => void this.confirmPending(),
      },
      {
        id: 'dm-discard-pending',
        key: 'Delete',
        label: t('actions.discardPending'),
        hint: 'Del',
        section: 'actions',
        showInMenu: pendingCount > 0,
        activeOn: () => this.state.pending.length > 0,
        handler: () => this.discardPending(),
      },
      {
        id: 'dm-select-all',
        key: 'a',
        modifiers: ['ctrl'],
        label: t('actions.selectAll'),
        section: 'actions',
        showInMenu: items.length > 0,
        activeOn: () => items.length > 0,
        handler: () => this.enterMultiSelectAndSelectAll(),
      },
      {
        id: 'dm-space',
        key: ' ',
        label: spaceLabel,
        hint: 'Space',
        activeOn: () => items.length > 0,
        handler: () => this.handleSpace(),
      },
      {
        id: 'dm-exit-select',
        key: 'Escape',
        label: t('actions.exitSelectMultiple'),
        breadcrumb: [
          t('item.selectedCount').replace('{count}', String(this.state.checkedIds.size)),
        ],
        hint: 'Esc',
        activeOn: () => multiSelectMode,
        handler: () => this.setMultiSelectMode(false),
      },
      {
        id: 'dm-remove-selected',
        key: 'Delete',
        label: t('actions.removeSelected'),
        hint: 'Del',
        trigger: 'hold',
        section: 'actions',
        showInMenu: multiSelectMode && checkedIds.size > 0,
        activeOn: () => multiSelectMode && checkedIds.size > 0,
        handler: () => void this.handleRemoveSelected(),
      },
      pairedKeyAction({
        id: 'dm-navigate',
        label: t('actions.navigate'),
        allowRepeat: true,
        activeOn: () => items.length > 0,
        negative: () => {
          this.setSelectedIndex((prev) => {
            if (prev <= 0) {
              window.core?.shell?.controlOmniBar?.('show')
              return -1
            }
            return prev - 1
          })
        },
        positive: () => {
          this.setSelectedIndex((prev) => {
            if (prev + 1 < items.length) {
              if (prev === -1) window.core?.shell?.controlOmniBar?.('hide')
              return prev + 1
            }
            return prev
          })
        },
      }),
      // Form rows: after the list's ↑↓, which is inactive while the form shows.
      pairedKeyAction({
        id: 'dm-add-rows',
        label: t('add.rows'),
        activeOn: () => this.draft !== null,
        negative: () => this.moveFormRow(-1),
        positive: () => this.moveFormRow(1),
      }),
      pairedKeyAction({
        id: 'dm-add-option',
        axis: 'horizontal',
        label: t('add.change'),
        activeOn: () => this.activeFormRow !== null && this.activeFormRow !== 'name',
        negative: () => this.cycleFormOption(-1),
        positive: () => this.cycleFormOption(1),
      }),
      {
        id: 'dm-enter',
        key: 'Enter',
        label: enterLabel,
        hint: '↵',
        activeOn: () => !multiSelectMode && selectedIndex >= 0 && selectedIndex < items.length,
        handler: () => {
          const item = items[selectedIndex]
          if (!item) return
          if (item.status === 'failed') {
            void this.resume(item.id)
            return
          }
          if (item.status === 'downloading') {
            void this.pause(item.id)
            return
          }
          if (item.status === 'paused') {
            void this.resume(item.id)
            return
          }
          void this.openFile(item.id)
        },
      },
      {
        id: 'dm-open-folder',
        key: 'Enter',
        modifiers: ['shift'],
        label: t('actions.openFolder'),
        section: 'actions',
        showInMenu: canOpenFolder,
        activeOn: () => {
          const { selectedIndex: idx, multiSelectMode: multi } = this.state
          const currentItems = this.filteredItems
          if (multi || idx < 0 || idx >= currentItems.length) return false
          const status = currentItems[idx]?.status
          return status !== 'failed' && status !== 'downloading' && status !== 'paused'
        },
        handler: () => {
          const item = items[selectedIndex]
          if (item) void this.openFolder(item.id)
        },
      },
      {
        id: 'dm-remove',
        key: 'Delete',
        label: deleteLabel,
        hint: 'Del',
        trigger: 'hold',
        activeOn: () => !multiSelectMode && selectedIndex >= 0 && selectedIndex < items.length,
        handler: () => void this.handleRemove(),
      },
      {
        id: 'dm-cancel',
        key: 'x',
        label: t('actions.cancel'),
        hint: 'X',
        activeOn: () =>
          !multiSelectMode &&
          (selected?.status === 'downloading' ||
            selected?.status === 'paused' ||
            selected?.status === 'queued'),
        handler: () => selected && void this.cancel(selected.id),
      },
    ]
  }
}
