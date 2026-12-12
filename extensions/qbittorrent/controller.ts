import { BaseExtensionController, setToolSearchPlaceholder } from '@nuxyorg/extension-sdk'
import type { DeeplinkSource, ShellAction } from '@nuxyorg/core'
import { pairedKeyAction } from '../ui-default/src/hooks/paired-key-action.ts'
import { invoke } from './utils/ipc.ts'
import { isTorrentLink } from './utils/torrent-link.ts'
import { parseAddDeeplink } from './utils/parse-deeplink.ts'
import { needsConfirmation, parseConfirmMode } from './utils/confirm.ts'
import { mapQbitError } from './utils/get-status.ts'
import { isCompletedTorrent } from './utils/state-label.ts'
import {
  RATE_PRESETS,
  nearestPresetIndex,
  parseRateLimit,
  stepRatePreset,
} from './utils/rate-limit.ts'
import type {
  GlobalLimits,
  QbitConnectionState,
  RateLimits,
  TorrentItem,
  TorrentPendingAction,
} from './types.ts'

const EXT_ID = 'com.nuxy.qbittorrent'
const POLL_INTERVAL_MS = 2000
export const MIN_PENDING_MS = 400

const PAUSED_STATES = new Set([
  'pauseddl',
  'pausedup',
  'stoppeddl',
  'stoppedup',
  'error',
  'missingfiles',
])

export type CopiedKind = 'magnet' | 'savePath'

export type LimitTarget = { kind: 'global' } | { kind: 'torrent'; hash: string; name: string }

/** The download/upload speed-limit editor (`L` for a torrent, `Ctrl+L` for qBittorrent). */
export interface LimitEditorState {
  target: LimitTarget
  /** Focused row: `0` = download, `1` = upload. */
  field: 0 | 1
  /** Bytes/s being edited; `0` = unlimited. */
  dl: number
  up: number
  original: { dl: number; up: number }
  /** Global only: qBittorrent's alternative speed limits are on. */
  altMode: boolean
  /** Omnibar text, read as a limit for the focused row. */
  input: string
  inputError: boolean
  presetOpen: boolean
  presetIndex: number
  saving: boolean
  error: string | null
  /** A list row had focus when the editor opened: it gets focus back on close. */
  fromList: boolean
}

const LIMIT_NOTICE_MS = 3000

export interface QbitState {
  torrents: TorrentItem[]
  query: string
  selectedIndex: number
  loading: boolean
  error: string | null
  connectionState: QbitConnectionState | null
  adding: boolean
  addError: string | null
  /** Lines of the last add deeplink that were not torrent links (not sent to qBittorrent). */
  skippedTargets: string[]
  /** Info notice (locale key) after an add, e.g. the torrent was already in the list. */
  addNotice: 'add.alreadyExists' | null
  /** Valid links of an add deeplink waiting for Enter (confirm) or Delete (discard). */
  pendingTargets: string[]
  /**
   * Focused action on the add/confirm button row: `0` = add, `1` = discard.
   * ← → moves it; Enter runs it.
   */
  confirmChoice: 0 | 1
  actionError: string | null
  copiedHash: string | null
  copiedKind: CopiedKind | null
  pendingActions: Record<string, TorrentPendingAction>
  limitEditor: LimitEditorState | null
  /** Info notice (locale key) after the global limits were saved. */
  limitNotice: 'limit.savedGlobal' | null
}

export function isPausedState(state: string): boolean {
  return PAUSED_STATES.has(state.toLowerCase())
}

export function isPendingResolved(
  action: TorrentPendingAction,
  state: string,
  itemPresent: boolean
): boolean {
  switch (action) {
    case 'pause':
      return isPausedState(state)
    case 'resume':
      return !isPausedState(state)
    case 'recheck':
      return state.toLowerCase().startsWith('checking')
    case 'reannounce':
      return itemPresent
    case 'remove':
      return !itemPresent
  }
}

export function resolvePendingActions(
  pending: Record<string, TorrentPendingAction>,
  torrents: TorrentItem[],
  pendingStartedAt: Record<string, number> = {},
  now = Date.now(),
  minDurationMs = MIN_PENDING_MS
): Record<string, TorrentPendingAction> {
  const next = { ...pending }
  for (const [hash, action] of Object.entries(pending)) {
    const startedAt = pendingStartedAt[hash] ?? 0
    if (now - startedAt < minDurationMs) continue
    const item = torrents.find((t) => t.hash === hash)
    if (isPendingResolved(action, item?.state ?? '', item !== undefined)) {
      delete next[hash]
    }
  }
  return next
}

export class QbittorrentController extends BaseExtensionController<QbitState> {
  private pollTimer: ReturnType<typeof setInterval> | null = null
  private lastAppliedDeeplinkPath: string | null = null
  private copiedTimer: ReturnType<typeof setTimeout> | null = null
  private pendingStartedAt: Record<string, number> = {}
  private pendingClearTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private limitNoticeTimer: ReturnType<typeof setTimeout> | null = null

  constructor(onUpdate: () => void) {
    super(
      EXT_ID,
      {
        torrents: [],
        query: '',
        selectedIndex: -1,
        loading: false,
        error: null,
        connectionState: null,
        adding: false,
        addError: null,
        skippedTargets: [],
        addNotice: null,
        pendingTargets: [],
        confirmChoice: 0,
        actionError: null,
        copiedHash: null,
        copiedKind: null,
        pendingActions: {},
        limitEditor: null,
        limitNotice: null,
      },
      onUpdate
    )
  }

  /** True while the centered add/confirm button row is showing. */
  get isChoicePanel(): boolean {
    return this.state.pendingTargets.length > 0 || (!this.state.limitEditor && this.isAddMode)
  }

  /** True while the speed-limit editor is showing (a held deeplink prompt wins over it). */
  get isLimitEditor(): boolean {
    return this.state.limitEditor !== null && this.state.pendingTargets.length === 0
  }

  getPendingAction(hash: string): TorrentPendingAction | null {
    return this.state.pendingActions[hash] ?? null
  }

  isItemPending(hash: string): boolean {
    return hash in this.state.pendingActions
  }

  private setPending(hash: string, action: TorrentPendingAction): void {
    this.pendingStartedAt[hash] = Date.now()
    this.store.setState({
      pendingActions: { ...this.state.pendingActions, [hash]: action },
    })
    this.schedulePendingClear(hash)
    window.core?.shell?.refreshShellActions()
  }

  private schedulePendingClear(hash: string): void {
    const existing = this.pendingClearTimers.get(hash)
    if (existing) clearTimeout(existing)

    const startedAt = this.pendingStartedAt[hash]
    if (!startedAt) return

    const remaining = MIN_PENDING_MS - (Date.now() - startedAt)
    if (remaining <= 0) return

    const timer = setTimeout(() => {
      this.pendingClearTimers.delete(hash)
      void this.refresh()
    }, remaining)
    this.pendingClearTimers.set(hash, timer)
  }

  private clearPending(hash: string): void {
    const timer = this.pendingClearTimers.get(hash)
    if (timer) {
      clearTimeout(timer)
      this.pendingClearTimers.delete(hash)
    }
    delete this.pendingStartedAt[hash]
    if (!(hash in this.state.pendingActions)) return
    const pendingActions = { ...this.state.pendingActions }
    delete pendingActions[hash]
    this.store.setState({ pendingActions })
    window.core?.shell?.refreshShellActions()
  }

  get isAddMode(): boolean {
    return isTorrentLink(this.state.query)
  }

  get filteredTorrents(): TorrentItem[] {
    if (this.isAddMode) return []
    const q = this.state.query.trim().toLowerCase()
    const torrents = q
      ? this.state.torrents.filter((t) => t.name.toLowerCase().includes(q))
      : this.state.torrents
    return torrents.slice().sort((a, b) => a.name.localeCompare(b.name))
  }

  connect(): void {
    this.syncSearchPlaceholder()
    this.store.setState({ loading: true })
    void this.refresh()
    this.pollTimer = setInterval(() => void this.refresh(), POLL_INTERVAL_MS)
    this.bindActions()
  }

  disconnect(): void {
    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer)
      this.pollTimer = null
    }
    if (this.copiedTimer) clearTimeout(this.copiedTimer)
    if (this.limitNoticeTimer) clearTimeout(this.limitNoticeTimer)
    for (const timer of this.pendingClearTimers.values()) clearTimeout(timer)
    this.pendingClearTimers.clear()
    this.pendingStartedAt = {}
    this.cleanups.forEach((fn) => fn())
    this.cleanups = []
    window.core?.shell?.registerShellActions(null)
    this.t.destroy()
  }

  syncSearchPlaceholder(): void {
    setToolSearchPlaceholder(this.t.t, 'search.placeholder')
  }

  setQuery(query: string): void {
    // In the limit editor the omnibar holds a limit, not a search.
    if (this.state.limitEditor) {
      this.setLimitInput(query)
      return
    }
    if (query === this.state.query) return
    const wasAdd = isTorrentLink(this.state.query)
    const nextAdd = isTorrentLink(query)
    this.store.setState({
      query,
      selectedIndex: -1,
      addError: null,
      actionError: null,
      // Fresh paste into add mode starts on Add.
      ...(nextAdd && !wasAdd ? { confirmChoice: 0 as const } : {}),
    })
    window.core?.shell?.refreshShellActions()
  }

  moveConfirmChoice(delta: number): void {
    if (!this.isChoicePanel) return
    const next = Math.max(0, Math.min(1, this.state.confirmChoice + delta)) as 0 | 1
    if (next === this.state.confirmChoice) return
    this.store.setState({ confirmChoice: next })
    window.core?.shell?.refreshShellActions()
  }

  setConfirmChoice(choice: 0 | 1): void {
    if (!this.isChoicePanel || choice === this.state.confirmChoice) return
    this.store.setState({ confirmChoice: choice })
    window.core?.shell?.refreshShellActions()
  }

  /** Enter on the add/confirm panel: run the focused button. */
  async activateConfirmChoice(): Promise<void> {
    if (this.state.confirmChoice === 1) {
      this.dismissChoicePanel()
      return
    }
    if (this.state.pendingTargets.length > 0) {
      await this.confirmPending()
      return
    }
    if (this.isAddMode && !this.state.adding) {
      await this.addTorrent(this.state.query.trim())
    }
  }

  /** Discard pending links, or clear the omnibar when pasting a magnet. */
  dismissChoicePanel(): void {
    if (this.state.pendingTargets.length > 0) {
      this.discardPending()
      return
    }
    if (this.isAddMode) {
      window.core?.shell?.controlOmniBar('clear')
      this.store.setState({ addError: null, confirmChoice: 0 })
      window.core?.shell?.refreshShellActions()
    }
  }

  setSelectedIndex(index: number | ((prev: number) => number)): void {
    const prev = this.state.selectedIndex
    const next = typeof index === 'function' ? index(prev) : index
    this.store.setState({ selectedIndex: next })
    window.core?.shell?.refreshShellActions()
  }

  async refresh(): Promise<void> {
    try {
      const torrents = await invoke<TorrentItem[]>('list')
      this.store.setState({
        torrents,
        loading: false,
        error: null,
        connectionState: null,
        actionError: null,
        pendingActions: resolvePendingActions(
          this.state.pendingActions,
          torrents,
          this.pendingStartedAt
        ),
      })
    } catch (err) {
      if (err instanceof Error) {
        const mapped = mapQbitError(err)
        this.store.setState({
          loading: false,
          error: mapped.message,
          connectionState: mapped.state,
        })
      } else {
        this.store.setState({
          loading: false,
          error: 'Failed to load torrents',
          connectionState: 'error',
        })
      }
    }
    window.core?.shell?.refreshShellActions()
  }

  async addTorrent(url: string): Promise<void> {
    this.store.setState({ adding: true, addError: null, addNotice: null })
    try {
      const result = await invoke<'added' | 'existing' | undefined>('add', { url })
      window.core?.shell?.controlOmniBar('clear')
      this.store.setState({
        adding: false,
        addNotice: result === 'existing' ? 'add.alreadyExists' : null,
      })
      await this.refresh()
    } catch (err) {
      this.store.setState({
        adding: false,
        addError: err instanceof Error ? err.message : 'Failed to add torrent',
      })
    }
  }

  /**
   * Handles the `nuxy://qbittorrent/add?url=...` deeplink. `path` is the
   * deeplink path+query suffix forwarded verbatim as `committedQuery`, `source`
   * its origin. `url` may hold one link per line: lines that are not torrent
   * links go to `skippedTargets` and are never sent. Depending on the
   * `confirmDeeplinks` setting the valid ones are added right away (one call
   * each) or wait in `pendingTargets` for the user (an unknown source or
   * unreadable setting waits). Idempotent for the same path so callers can
   * retry on every `updated()` cycle without double-adding the same torrent.
   * Call {@link forgetAppliedDeeplink} when the shell clears `committedQuery`
   * between consecutive magnets so the same path can be confirmed again.
   */
  async applyDeeplinkPath(path: string, source?: DeeplinkSource | null): Promise<boolean> {
    const parsed = parseAddDeeplink(path)
    if (!parsed) return false
    if (this.lastAppliedDeeplinkPath === path) return true

    this.lastAppliedDeeplinkPath = path
    this.store.setState({ skippedTargets: parsed.invalid })
    if (parsed.targets.length === 0) return true

    const mode = await invoke<string>('getConfirmMode')
      .then(parseConfirmMode)
      .catch(() => 'always' as const)
    if (needsConfirmation(mode, source)) {
      const pendingTargets = [...this.state.pendingTargets]
      for (const target of parsed.targets) {
        if (!pendingTargets.includes(target)) pendingTargets.push(target)
      }
      // The prompt takes the keys (Delete discards): focus leaves the omnibar.
      if (this.state.pendingTargets.length === 0) window.core?.shell?.controlOmniBar?.('hide')
      this.store.setState({ pendingTargets, confirmChoice: 0 })
      window.core?.shell?.refreshShellActions()
      return true
    }
    for (const target of parsed.targets) {
      await this.addTorrent(target)
    }
    return true
  }

  /** Clears idempotency so the next `applyDeeplinkPath` can run even for the same path. */
  forgetAppliedDeeplink(): void {
    this.lastAppliedDeeplinkPath = null
  }

  /** Adds every held link, one call each (Enter while links are pending). */
  async confirmPending(): Promise<void> {
    const targets = this.state.pendingTargets
    if (targets.length === 0) return
    this.endPending()
    for (const target of targets) {
      await this.addTorrent(target)
    }
  }

  /** Drops every held link without adding it (Delete while links are pending). */
  discardPending(): void {
    if (this.state.pendingTargets.length === 0) return
    this.endPending()
  }

  /** The held-links prompt is answered: the omnibar gets focus back unless a list had it. */
  private endPending(): void {
    this.store.setState({ pendingTargets: [], skippedTargets: [], confirmChoice: 0 })
    if (this.state.selectedIndex < 0) window.core?.shell?.controlOmniBar?.('show')
    window.core?.shell?.refreshShellActions()
  }

  private async runTorrentAction(
    hash: string,
    channel: 'pause' | 'resume' | 'recheck' | 'reannounce'
  ): Promise<void> {
    const pendingAction: TorrentPendingAction =
      channel === 'pause' ? 'pause' : channel === 'resume' ? 'resume' : channel
    this.setPending(hash, pendingAction)
    try {
      await invoke(channel, { hash })
      await this.refresh()
    } catch (err) {
      this.clearPending(hash)
      this.store.setState({ actionError: err instanceof Error ? err.message : 'Action failed' })
      throw err
    }
  }

  async togglePause(item: TorrentItem): Promise<void> {
    await this.runTorrentAction(item.hash, isPausedState(item.state) ? 'resume' : 'pause')
  }

  async recheck(item: TorrentItem): Promise<void> {
    await this.runTorrentAction(item.hash, 'recheck')
  }

  async reannounce(item: TorrentItem): Promise<void> {
    await this.runTorrentAction(item.hash, 'reannounce')
  }

  async remove(item: TorrentItem, deleteFiles: boolean): Promise<void> {
    this.setPending(item.hash, 'remove')
    try {
      await invoke('remove', { hash: item.hash, deleteFiles })
    } catch (err) {
      this.clearPending(item.hash)
      this.store.setState({ actionError: err instanceof Error ? err.message : 'Action failed' })
      throw err
    }

    const remainingCount = this.filteredTorrents.length - 1
    await this.refresh()
    if (remainingCount <= 0) {
      this.store.setState({ selectedIndex: -1 })
      return
    }
    this.setSelectedIndex((prev) => Math.min(prev, remainingCount - 1))
  }

  async copyMagnet(item: TorrentItem): Promise<void> {
    await invoke('copyMagnet', { magnetUri: item.magnetUri })
    this.flashCopied(item.hash, 'magnet')
  }

  async copySavePath(item: TorrentItem): Promise<void> {
    await invoke('copySavePath', { savePath: item.savePath })
    this.flashCopied(item.hash, 'savePath')
  }

  async openSavePath(item: TorrentItem): Promise<void> {
    await invoke('openSavePath', { savePath: item.savePath })
  }

  private flashCopied(hash: string, kind: CopiedKind): void {
    this.store.setState({ copiedHash: hash, copiedKind: kind })
    if (this.copiedTimer) clearTimeout(this.copiedTimer)
    this.copiedTimer = setTimeout(
      () => this.store.setState({ copiedHash: null, copiedKind: null }),
      1500
    )
  }

  // ── Speed limits ──────────────────────────────────────────────────────────

  openTorrentLimits(item: TorrentItem): void {
    this.openLimitEditor(
      { kind: 'torrent', hash: item.hash, name: item.name },
      { dl: item.dlLimit, up: item.upLimit, altMode: false }
    )
  }

  async openGlobalLimits(): Promise<void> {
    try {
      const limits = await invoke<GlobalLimits>('getGlobalLimits')
      this.openLimitEditor({ kind: 'global' }, limits)
    } catch (err) {
      this.store.setState({
        actionError: err instanceof Error ? err.message : 'Failed to read speed limits',
      })
      window.core?.shell?.refreshShellActions()
    }
  }

  private openLimitEditor(target: LimitTarget, limits: GlobalLimits): void {
    const fromList = this.state.selectedIndex >= 0
    this.store.setState({
      query: '',
      actionError: null,
      limitNotice: null,
      limitEditor: {
        target,
        field: 0,
        dl: limits.dl,
        up: limits.up,
        original: { dl: limits.dl, up: limits.up },
        altMode: limits.altMode,
        input: '',
        inputError: false,
        presetOpen: false,
        presetIndex: 0,
        saving: false,
        error: null,
        fromList,
      },
    })
    // The value is typed into the omnibar.
    window.core?.shell?.controlOmniBar?.('clear')
    window.core?.shell?.controlOmniBar?.('show')
    setToolSearchPlaceholder(this.t.t, 'limit.placeholder')
    window.core?.shell?.refreshShellActions()
  }

  closeLimitEditor(): void {
    const editor = this.state.limitEditor
    if (!editor) return
    this.store.setState({ limitEditor: null, query: '' })
    this.syncSearchPlaceholder()
    window.core?.shell?.controlOmniBar?.('clear')
    const backToList = editor.fromList && this.state.selectedIndex >= 0
    window.core?.shell?.controlOmniBar?.(backToList ? 'hide' : 'show')
    window.core?.shell?.refreshShellActions()
  }

  private updateLimitEditor(patch: Partial<LimitEditorState>): void {
    const editor = this.state.limitEditor
    if (!editor) return
    this.store.setState({ limitEditor: { ...editor, ...patch } })
    window.core?.shell?.refreshShellActions()
  }

  private get limitKey(): 'dl' | 'up' {
    return this.state.limitEditor?.field === 1 ? 'up' : 'dl'
  }

  /** Sets the focused row's value and starts the omnibar over. */
  private setLimitValue(value: number): void {
    this.updateLimitEditor({
      [this.limitKey]: value,
      input: '',
      inputError: false,
      presetOpen: false,
      error: null,
    })
    window.core?.shell?.controlOmniBar?.('clear')
  }

  private setLimitInput(text: string): void {
    const trimmed = text.trim()
    if (!trimmed) {
      this.updateLimitEditor({ input: text, inputError: false })
      return
    }
    const parsed = parseRateLimit(trimmed)
    if (parsed === null) {
      this.updateLimitEditor({ input: text, inputError: true })
      return
    }
    this.updateLimitEditor({ input: text, inputError: false, error: null, [this.limitKey]: parsed })
  }

  /** ↑/↓: switch row, or move in the open preset list. */
  moveLimitFocus(delta: number): void {
    const editor = this.state.limitEditor
    if (!editor) return
    if (editor.presetOpen) {
      const presetIndex = Math.max(0, Math.min(RATE_PRESETS.length - 1, editor.presetIndex + delta))
      this.updateLimitEditor({ presetIndex })
      return
    }
    const field = Math.max(0, Math.min(1, editor.field + delta)) as 0 | 1
    if (field === editor.field) return
    this.updateLimitEditor({ field, input: '', inputError: false })
    window.core?.shell?.controlOmniBar?.('clear')
  }

  /** ←/→: previous / next preset for the focused row. */
  stepLimitPreset(delta: number): void {
    const editor = this.state.limitEditor
    if (!editor) return
    this.setLimitValue(stepRatePreset(editor[this.limitKey], delta))
  }

  toggleLimitPresets(): void {
    const editor = this.state.limitEditor
    if (!editor) return
    if (editor.presetOpen) {
      this.updateLimitEditor({ presetOpen: false })
      return
    }
    this.updateLimitEditor({
      presetOpen: true,
      presetIndex: nearestPresetIndex(editor[this.limitKey]),
    })
  }

  pickLimitPreset(index?: number): void {
    const editor = this.state.limitEditor
    if (!editor) return
    const value = RATE_PRESETS[index ?? editor.presetIndex]
    if (value === undefined) return
    this.setLimitValue(value)
  }

  /** Pointer pick from a row's preset list. */
  chooseLimit(field: 0 | 1, value: number): void {
    this.setLimitField(field)
    this.setLimitValue(value)
  }

  /** Focuses a row (pointer click on it). */
  setLimitField(field: 0 | 1): void {
    const editor = this.state.limitEditor
    if (!editor || editor.field === field) return
    this.updateLimitEditor({ field, input: '', inputError: false, presetOpen: false })
    window.core?.shell?.controlOmniBar?.('clear')
  }

  /** Sends the changed directions; closes on success, keeps the editor open on failure. */
  async saveLimits(): Promise<void> {
    const editor = this.state.limitEditor
    if (!editor || editor.saving || editor.inputError) return

    const changes: RateLimits = {}
    if (editor.dl !== editor.original.dl) changes.dl = editor.dl
    if (editor.up !== editor.original.up) changes.up = editor.up
    if (changes.dl === undefined && changes.up === undefined) {
      this.closeLimitEditor()
      return
    }

    this.updateLimitEditor({ saving: true, error: null })
    try {
      if (editor.target.kind === 'torrent') {
        await invoke('setTorrentLimits', { hash: editor.target.hash, ...changes })
      } else {
        await invoke('setGlobalLimits', changes)
      }
    } catch (err) {
      this.updateLimitEditor({
        saving: false,
        error: err instanceof Error ? err.message : 'Failed to set the speed limit',
      })
      return
    }

    this.closeLimitEditor()
    if (editor.target.kind === 'global') this.flashLimitNotice()
    await this.refresh()
  }

  private flashLimitNotice(): void {
    this.store.setState({ limitNotice: 'limit.savedGlobal' })
    if (this.limitNoticeTimer) clearTimeout(this.limitNoticeTimer)
    this.limitNoticeTimer = setTimeout(
      () => this.store.setState({ limitNotice: null }),
      LIMIT_NOTICE_MS
    )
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
   * Add/confirm panel: ← → moves the focused button, Enter runs it, Delete discards.
   * Listed before list bindings so they win on the same keys.
   */
  private choicePanelActions(): ShellAction[] {
    const t = this.t.t
    const count = this.state.pendingTargets.length
    const onPanel = () => this.isChoicePanel
    const addLabel =
      count > 0 ? t('actions.confirmPending', { count }, count) : t('actions.addTorrent')
    const focusedAdd = this.state.confirmChoice === 0

    return [
      pairedKeyAction({
        id: 'qbit-choice-nav',
        label: t('actions.navigate'),
        axis: 'horizontal',
        allowRepeat: true,
        activeOn: onPanel,
        negative: () => this.moveConfirmChoice(-1),
        positive: () => this.moveConfirmChoice(1),
      }),
      {
        id: 'qbit-activate-choice',
        key: 'Enter',
        label: focusedAdd ? addLabel : t('actions.discardPending'),
        hint: '↵',
        section: 'actions',
        showInMenu: true,
        activeOn: () => this.isChoicePanel && !this.state.adding,
        handler: () => void this.activateConfirmChoice(),
      },
      {
        id: 'qbit-discard-pending',
        key: 'Delete',
        label: t('actions.discardPending'),
        hint: 'Del',
        section: 'actions',
        showInMenu: count > 0,
        activeOn: () => this.state.pendingTargets.length > 0,
        handler: () => this.discardPending(),
      },
    ]
  }

  /** Speed-limit editor: rows ↑↓, presets ←→ / Space, Enter saves, Esc cancels. */
  private limitEditorActions(): ShellAction[] {
    const t = this.t.t
    const editor = this.state.limitEditor!
    // activeOn runs later than this build: read the live editor state.
    const live = (): LimitEditorState =>
      this.state.limitEditor ?? { ...editor, presetOpen: false, saving: true }
    const breadcrumb = [
      editor.target.kind === 'torrent' ? editor.target.name : t('limit.globalTitle'),
    ]

    return [
      pairedKeyAction({
        id: 'qbit-limit-focus',
        label: editor.presetOpen ? t('actions.navigate') : t('limit.switchField'),
        allowRepeat: true,
        negative: () => this.moveLimitFocus(-1),
        positive: () => this.moveLimitFocus(1),
      }),
      pairedKeyAction({
        id: 'qbit-limit-step',
        label: t('limit.stepPreset'),
        axis: 'horizontal',
        allowRepeat: true,
        activeOn: () => !live().presetOpen && !live().saving,
        negative: () => this.stepLimitPreset(-1),
        positive: () => this.stepLimitPreset(1),
      }),
      {
        id: 'qbit-limit-presets',
        key: ' ',
        label: t('limit.presets'),
        hint: 'Space',
        section: 'actions',
        showInMenu: true,
        // Once the omnibar holds text, Space is typed (e.g. "500 KB").
        activeOn: () => !live().saving && (live().presetOpen || live().input === ''),
        handler: () => this.toggleLimitPresets(),
      },
      {
        id: 'qbit-limit-pick',
        key: 'Enter',
        label: t('limit.pickPreset'),
        hint: '↵',
        activeOn: () => live().presetOpen,
        handler: () => this.pickLimitPreset(),
      },
      {
        id: 'qbit-limit-save',
        key: 'Enter',
        label: t('limit.save'),
        hint: '↵',
        section: 'actions',
        showInMenu: true,
        activeOn: () => !live().presetOpen && !live().saving && !live().inputError,
        handler: () => void this.saveLimits(),
      },
      {
        id: 'qbit-limit-cancel',
        key: 'Escape',
        label: editor.presetOpen ? t('limit.closePresets') : t('limit.cancel'),
        breadcrumb,
        hint: 'Esc',
        handler: () => {
          if (this.state.limitEditor?.presetOpen) {
            this.updateLimitEditor({ presetOpen: false })
            return
          }
          this.closeLimitEditor()
        },
      },
    ]
  }

  private buildActions(): ShellAction[] {
    const t = this.t.t

    if (this.isChoicePanel) {
      return this.choicePanelActions()
    }
    if (this.isLimitEditor) {
      return this.limitEditorActions()
    }

    const items = this.filteredTorrents
    const { selectedIndex } = this.state
    const selected = selectedIndex >= 0 ? items[selectedIndex] : null

    return [
      pairedKeyAction({
        id: 'qbit-navigate',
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
      {
        id: 'qbit-toggle-pause',
        key: 'Enter',
        label:
          selected && isCompletedTorrent(selected)
            ? t('actions.openFolder')
            : selected && isPausedState(selected.state)
              ? t('actions.resume')
              : t('actions.pause'),
        hint: '↵',
        activeOn: () =>
          !!selected &&
          !this.isItemPending(selected.hash) &&
          (!isCompletedTorrent(selected) || !!selected.savePath),
        handler: () => {
          if (!selected) return
          if (isCompletedTorrent(selected)) {
            void this.openSavePath(selected)
            return
          }
          void this.togglePause(selected)
        },
      },
      {
        id: 'qbit-copy-magnet',
        key: 'c',
        label: t('actions.copyMagnet'),
        section: 'actions',
        showInMenu: !!selected,
        activeOn: () => !!selected && !this.isItemPending(selected.hash),
        handler: () => selected && void this.copyMagnet(selected),
      },
      {
        id: 'qbit-copy-save-path',
        key: 'c',
        modifiers: ['shift'],
        label: t('actions.copySavePath'),
        section: 'actions',
        showInMenu: !!selected,
        activeOn: () => !!selected && !this.isItemPending(selected.hash),
        handler: () => selected && void this.copySavePath(selected),
      },
      {
        id: 'qbit-open-folder',
        key: 'o',
        label: t('actions.openFolder'),
        section: 'actions',
        showInMenu: !!selected,
        activeOn: () => !!selected && !this.isItemPending(selected.hash) && !!selected.savePath,
        handler: () => selected && void this.openSavePath(selected),
      },
      {
        id: 'qbit-recheck',
        key: 'r',
        label: t('actions.recheck'),
        section: 'actions',
        showInMenu: !!selected,
        activeOn: () => !!selected && !this.isItemPending(selected.hash),
        handler: () => selected && void this.recheck(selected),
      },
      {
        id: 'qbit-reannounce',
        key: 'r',
        modifiers: ['shift'],
        label: t('actions.reannounce'),
        section: 'actions',
        showInMenu: !!selected,
        activeOn: () => !!selected && !this.isItemPending(selected.hash),
        handler: () => selected && void this.reannounce(selected),
      },
      {
        id: 'qbit-set-limit',
        key: 'l',
        label: t('actions.setLimit'),
        section: 'actions',
        showInMenu: !!selected,
        activeOn: () => !!selected && !this.isItemPending(selected.hash),
        handler: () => selected && this.openTorrentLimits(selected),
      },
      {
        id: 'qbit-global-limit',
        key: 'l',
        modifiers: ['ctrl'],
        label: t('actions.setGlobalLimit'),
        section: 'actions',
        showInMenu: !this.state.error,
        activeOn: () => !this.state.error,
        handler: () => void this.openGlobalLimits(),
      },
      {
        id: 'qbit-remove',
        key: 'Delete',
        label: t('actions.removeKeepData'),
        hint: 'Del',
        trigger: 'hold',
        section: 'actions',
        showInMenu: !!selected,
        activeOn: () => !!selected && !this.isItemPending(selected.hash),
        handler: () => selected && void this.remove(selected, false),
      },
      {
        id: 'qbit-remove-with-data',
        key: 'Delete',
        modifiers: ['shift'],
        label: t('actions.removeWithData'),
        trigger: 'hold',
        section: 'actions',
        showInMenu: !!selected,
        activeOn: () => !!selected && !this.isItemPending(selected.hash),
        handler: () => selected && void this.remove(selected, true),
      },
    ]
  }
}
