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
  CopyField,
  CopyResult,
  Entry,
  EntryDetails,
  ListResult,
  LockState,
  Status,
} from './types.ts'
import { EXT_ID, invoke } from './utils/ipc.ts'

/** How often `status` is asked while the master password dialog is open. */
const POLL_MS = 500
/** These need the user to fix something first: opening the dialog again would not help. */
const NO_AUTO_UNLOCK = new Set(['noDatabase', 'missing'])

export interface KeepassxcViewState {
  loaded: boolean
  query: string
  result: ListResult | null
  /** `-1`: the omnibar has focus and no row is selected (list focus rule). */
  selectedIndex: number
  details: EntryDetails | null
  /** A list / details call failed (not an unlock error, which comes with the status). */
  loadError: string | null
}

export class KeepassxcController extends BaseExtensionController<KeepassxcViewState> {
  private connected = false
  private pollTimer: ReturnType<typeof setTimeout> | null = null
  private generation = 0
  private detailsGeneration = 0

  constructor(onUpdate: () => void) {
    super(
      EXT_ID,
      {
        loaded: false,
        query: '',
        result: null,
        selectedIndex: OMNIBAR_INDEX,
        details: null,
        loadError: null,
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
    void this.open()
  }

  disconnect(): void {
    if (!this.connected) return
    this.connected = false
    this.stopPolling()
    this.generation++
    this.cleanups.forEach((fn) => fn())
    this.cleanups = []
    this.t.destroy()
  }

  /** Opening the tool on a locked database asks for the master password right away. */
  private async open(): Promise<void> {
    await this.load(true)
    if (!this.connected) return
    const s = this.state.result
    if (s?.state === 'locked' && !(s.error && NO_AUTO_UNLOCK.has(s.error))) await this.unlock()
    else if (s?.state === 'unlocking') this.schedulePoll()
  }

  // ── Loading ─────────────────────────────────────────────────────────────────

  setQuery(query: string): void {
    if (query === this.state.query && this.state.loaded) return
    this.store.setState({ query, selectedIndex: releaseListFocus(this.state.selectedIndex) })
    void this.load(false)
  }

  async load(refresh: boolean): Promise<void> {
    const generation = ++this.generation
    try {
      const result = await invoke<ListResult>('list', { query: this.state.query, refresh })
      if (generation !== this.generation) return
      const prev = this.selected?.path
      const at = prev ? result.entries.findIndex((e) => e.path === prev) : -1
      const selectedIndex =
        at >= 0 ? at : clampListFocus(this.state.selectedIndex, result.entries.length)
      this.store.setState({ loaded: true, loadError: null, result, selectedIndex })
      window.core?.shell?.refreshShellActions()
      if (this.selected?.path !== this.state.details?.path) void this.loadDetails()
    } catch (err) {
      if (generation !== this.generation) return
      this.store.setState({
        loaded: true,
        loadError: err instanceof Error ? err.message : String(err),
      })
    }
  }

  private async loadDetails(): Promise<void> {
    const entry = this.selected
    const generation = ++this.detailsGeneration
    if (!entry) {
      this.store.setState({ details: null })
      return
    }
    try {
      const details = await invoke<EntryDetails | null>('details', { path: entry.path })
      if (generation === this.detailsGeneration) this.store.setState({ details })
    } catch (err) {
      logCaughtError(EXT_ID, err, 'details')
    }
  }

  private setStatus(s: Status): void {
    const prev = this.state.result
    const unlocked = s.state === 'unlocked'
    this.store.setState({
      result: {
        ...s,
        entries: unlocked ? (prev?.entries ?? []) : [],
        total: unlocked ? (prev?.total ?? 0) : 0,
      },
      selectedIndex: unlocked ? this.state.selectedIndex : OMNIBAR_INDEX,
      details: unlocked ? this.state.details : null,
    })
    if (!unlocked && listHasFocus(this.state.selectedIndex)) {
      window.core?.shell?.controlOmniBar?.('show')
    }
    window.core?.shell?.refreshShellActions()
  }

  // ── Lock state ──────────────────────────────────────────────────────────────

  async unlock(): Promise<void> {
    try {
      const s = await invoke<Status>('unlock')
      if (!this.connected) return
      this.setStatus(s)
      if (s.state === 'unlocking') this.schedulePoll()
      else if (s.state === 'unlocked') await this.load(true)
    } catch (err) {
      logCaughtError(EXT_ID, err, 'unlock')
    }
  }

  async lock(): Promise<void> {
    try {
      this.setStatus(await invoke<Status>('lock'))
    } catch (err) {
      logCaughtError(EXT_ID, err, 'lock')
    }
  }

  private stopPolling(): void {
    if (this.pollTimer) clearTimeout(this.pollTimer)
    this.pollTimer = null
  }

  /** The dialog runs outside Nuxy: ask until the state leaves `unlocking`. */
  private schedulePoll(): void {
    this.stopPolling()
    if (!this.connected) return
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null
      void (async () => {
        try {
          const s = await invoke<Status>('status')
          if (!this.connected) return
          this.setStatus(s)
          if (s.state === 'unlocking') this.schedulePoll()
          else if (s.state === 'unlocked') await this.load(true)
        } catch (err) {
          logCaughtError(EXT_ID, err, 'status')
        }
      })()
    }, POLL_MS)
  }

  // ── Derived ─────────────────────────────────────────────────────────────────

  get lockState(): LockState {
    return this.state.result?.state ?? 'locked'
  }

  get rows(): Entry[] {
    return this.state.result?.entries ?? []
  }

  get selected(): Entry | null {
    return this.rows[this.state.selectedIndex] ?? null
  }

  /** The entry Enter acts on: the selected one, or the first result of a typed query. */
  get target(): Entry | null {
    if (this.selected) return this.selected
    return this.state.query.trim() ? (this.rows[0] ?? null) : null
  }

  get selectedDetails(): EntryDetails | null {
    const d = this.state.details
    return d && d.path === this.selected?.path ? d : null
  }

  get errorText(): string | null {
    const t = this.t.t
    const err = this.state.result?.error
    if (err && this.lockState === 'locked') return t(`error.${err}`)
    if (this.state.loadError) return t('error.load', { message: this.state.loadError })
    return null
  }

  get emptyText(): string {
    const t = this.t.t
    const q = this.state.query.trim()
    return q ? t('empty.noMatch', { query: q }) : t('empty.none')
  }

  move(delta: number): void {
    this.focusRow(moveListFocus(this.state.selectedIndex, delta, this.rows.length))
  }

  private focusRow(next: number): void {
    if (next === this.state.selectedIndex) return
    this.store.setState({ selectedIndex: next, details: null })
    window.core?.shell?.refreshShellActions()
    void this.loadDetails()
  }

  // ── Actions ─────────────────────────────────────────────────────────────────

  async copy(field: CopyField): Promise<void> {
    const entry = this.target
    if (!entry) return
    const t = this.t.t
    let result: CopyResult
    try {
      result = await invoke<CopyResult>('copy', { path: entry.path, field })
    } catch (err) {
      logCaughtError(EXT_ID, err, 'copy')
      result = { ok: false, reason: 'failed' }
    }
    if (!result.ok) {
      const message =
        result.reason === 'empty'
          ? t('copyError.empty', { field: t(`field.${field}`) })
          : t(`copyError.${result.reason}`)
      window.UI?.toast?.(message, { type: 'error' })
      if (result.reason === 'locked') await this.load(false)
      return
    }
    const what = t(`copied.${field}`)
    window.UI?.toast?.(
      result.clearAfterSec > 0 ? t('copied.clears', { what, sec: result.clearAfterSec }) : what
    )
    // Out of the way so the user can paste into the window underneath.
    window.core?.window?.hide?.()
  }

  async openUrl(): Promise<void> {
    const entry = this.target
    if (!entry) return
    try {
      await invoke<boolean>('openUrl', { path: entry.path })
    } catch (err) {
      logCaughtError(EXT_ID, err, 'openUrl')
    }
  }

  // ── Shell actions ───────────────────────────────────────────────────────────

  getKeyActions(): ShellAction[] {
    const t = this.t.t
    const unlocked = () => this.lockState === 'unlocked'
    const hasTarget = () => unlocked() && this.target !== null
    const locked = this.lockState === 'locked'
    return [
      listNavKeyAction({
        id: 'kp-nav',
        label: t('actions.navigate'),
        activeOn: () => this.rows.length > 0,
        getIndex: () => this.state.selectedIndex,
        setIndex: (i) => this.focusRow(i),
        getCount: () => this.rows.length,
      }),
      {
        id: 'kp-enter',
        key: 'Enter',
        label: locked ? t('actions.unlock') : t('actions.copyPassword'),
        hint: '↵',
        activeOn: () => (this.lockState === 'locked' ? true : hasTarget()),
        handler: () => {
          if (this.lockState === 'locked') void this.unlock()
          else void this.copy('password')
        },
      },
      {
        id: 'kp-username',
        key: 'Enter',
        modifiers: ['shift'],
        label: t('actions.copyUsername'),
        hint: ['⇧', '↵'],
        section: 'actions',
        activeOn: hasTarget,
        handler: () => void this.copy('username'),
      },
      {
        id: 'kp-totp',
        key: 't',
        modifiers: ['ctrl'],
        label: t('actions.copyTotp'),
        hint: ['⌃', 'T'],
        section: 'actions',
        activeOn: hasTarget,
        handler: () => void this.copy('totp'),
      },
      {
        id: 'kp-open',
        key: 'o',
        modifiers: ['ctrl'],
        label: t('actions.openUrl'),
        hint: ['⌃', 'O'],
        section: 'actions',
        activeOn: hasTarget,
        handler: () => void this.openUrl(),
      },
      {
        id: 'kp-refresh',
        key: 'r',
        modifiers: ['ctrl'],
        label: t('actions.refresh'),
        hint: ['⌃', 'R'],
        section: 'actions',
        activeOn: unlocked,
        handler: () => void this.load(true),
      },
      {
        id: 'kp-lock',
        key: 'l',
        modifiers: ['ctrl'],
        label: t('actions.lock'),
        hint: ['⌃', 'L'],
        section: 'actions',
        // Also while unlocking: it closes a dialog / session that never answers.
        activeOn: () => this.lockState !== 'locked',
        handler: () => void this.lock(),
      },
    ]
  }
}
