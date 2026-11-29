import type { ShellAction } from '@nuxyorg/core'
import { formatRemaining, logCaughtError, tokenizeQuery, waitForKeyRelease } from '@nuxyorg/core'
import { BaseExtensionController, setToolSearchPlaceholder } from '@nuxyorg/extension-sdk'
import { pairedKeyAction } from '../ui-default/src/hooks/paired-key-action.ts'
import {
  OMNIBAR_INDEX,
  clampListFocus,
  listHasFocus,
  releaseListFocus,
  syncOmniBarFocus,
} from '../ui-default/src/hooks/list-focus.ts'
import type { CreateResult, ListResult, ParsedReminder, ParsedWhen, Reminder } from './types.ts'
import { formatRepeatInput, formatWhenInput, parseReminderInput, parseWhen } from './utils/parse.ts'
import { describeRepeat, formatDue } from './utils/format.ts'
import {
  SORTS,
  STATE_FILTERS,
  applyToken,
  filterReminders,
  hasToken,
  isDone,
  parseQuery,
  removeToken,
  type ParsedQuery,
} from './utils/query.ts'
import { EXT_ID, invoke } from './utils/ipc.ts'
import { DetailPanel } from '../shared/detail-panel.ts'

export const TICK_MS = 1000
/** Background reload while the tool is open (fired reminders move to done). */
export const RELOAD_MS = 30_000
export const KEY_RELEASE_TIMEOUT_MS = 3000
export const SNOOZE_OPTIONS = [5, 10, 30] as const

export interface EditState {
  id: string
  /** 0 = text, 1 = time. */
  field: 0 | 1
  text: string
  when: string
  /** Initial `when`, to send only a changed time. */
  initialWhen: string
  /** Omnibar query to restore when the form closes. */
  savedQuery: string
}

export interface RemindersState {
  /** The detail panel has keyboard focus: ↑↓ scroll it instead of the list. */
  detailFocused: boolean
  query: string
  reminders: Reminder[] | null
  loading: boolean
  error: string | null
  now: number
  /** `-1`: the omnibar has focus and no row is selected (list focus rule). */
  selectedIndex: number
  checked: string[]
  edit: EditState | null
}

export class RemindersController extends BaseExtensionController<RemindersState> {
  readonly detailPanel = new DetailPanel({
    isFocused: () => this.state.detailFocused,
    setFocused: (detailFocused) => this.store.setState({ detailFocused }),
    refresh: () => window.core?.shell?.refreshShellActions(),
  })
  private generation = 0
  private tickTimer: ReturnType<typeof setInterval> | null = null
  private lastReload = 0
  private pendingFocus: string | null = null
  private appliedDeeplink: string | null = null

  constructor(onUpdate: () => void) {
    super(
      EXT_ID,
      {
        query: '',
        reminders: null,
        loading: false,
        error: null,
        now: Date.now(),
        selectedIndex: OMNIBAR_INDEX,
        checked: [],
        edit: null,
        detailFocused: false,
      },
      onUpdate
    )
  }

  connect(): void {
    this.syncSearchPlaceholder()
    window.core?.shell?.registerShellActions(() => this.getKeyActions())
    this.cleanups.push(() => window.core?.shell?.registerShellActions(null))
    // Another row, query or the edit form: the detail starts at the top, focus on the list.
    this.cleanups.push(
      this.detailPanel.follow(this.store, (s) => `${s.selectedIndex}|${s.query}|${s.edit !== null}`)
    )
    this.tickTimer = setInterval(() => this.tick(), TICK_MS)
    void this.load()
  }

  disconnect(): void {
    if (this.tickTimer) clearInterval(this.tickTimer)
    this.tickTimer = null
    this.generation++
    this.cleanups.forEach((fn) => fn())
    this.cleanups = []
    this.detailPanel.destroy()
    this.t.destroy()
  }

  syncSearchPlaceholder(): void {
    setToolSearchPlaceholder(this.t.t, 'search.placeholder')
  }

  get locale(): string {
    return this.t.locale || 'en'
  }

  // ── Derived ─────────────────────────────────────────────────────────────────

  /** Query that drives the list (the saved one while the edit form owns the omnibar). */
  get listQuery(): string {
    return this.state.edit?.savedQuery ?? this.state.query
  }

  get parsed(): ParsedQuery {
    return parseQuery(this.listQuery)
  }

  /** Free text that parses as a new reminder (Enter creates it). */
  get candidate(): ParsedReminder | null {
    if (this.state.edit) return null
    const text = this.parsed.text
    return text ? parseReminderInput(text, this.state.now) : null
  }

  get rows(): Reminder[] {
    const q = this.parsed
    const list = this.state.reminders ?? []
    return filterReminders(list, this.candidate ? { ...q, text: '' } : q, this.state.now)
  }

  get selected(): Reminder | null {
    return this.rows[this.state.selectedIndex] ?? null
  }

  get editing(): Reminder | null {
    const id = this.state.edit?.id
    return id ? (this.state.reminders?.find((r) => r.id === id) ?? null) : null
  }

  /** Live preview of the edit form's time field. */
  get whenPreview(): ParsedWhen | null {
    const edit = this.state.edit
    return edit ? parseWhen(edit.when, this.state.now) : null
  }

  /** Rows bulk actions apply to: the checked ones, else the current row. */
  get targets(): Reminder[] {
    const list = this.state.reminders ?? []
    if (this.state.checked.length) return list.filter((r) => this.state.checked.includes(r.id))
    return this.selected ? [this.selected] : []
  }

  get summary(): string {
    const t = this.t.t
    const count = this.rows.length
    const parts = [t('summary.reminders', { count }, count)]
    if (this.state.checked.length) {
      parts.push(t('summary.selected', { count: this.state.checked.length }))
    }
    return parts.join(' · ')
  }

  isChecked(id: string): boolean {
    return this.state.checked.includes(id)
  }

  remaining(r: Reminder): string {
    return formatRemaining(r.dueAt - this.state.now, this.locale)
  }

  due(at: number): string {
    return formatDue(at, this.state.now, this.locale)
  }

  describeWhen(p: { dueAt: number; repeat?: Reminder['repeat'] }): string {
    return p.repeat ? describeRepeat(p.repeat, this.locale, this.t.t) : this.due(p.dueAt)
  }

  // ── Loading ─────────────────────────────────────────────────────────────────

  async load(): Promise<void> {
    const generation = ++this.generation
    this.lastReload = Date.now()
    this.store.setState({ loading: true })
    try {
      const res = await invoke<ListResult>('list')
      if (generation !== this.generation) return
      this.store.setState({ reminders: res.reminders, loading: false, error: null })
    } catch (err) {
      if (generation !== this.generation) return
      this.store.setState({
        reminders: this.state.reminders ?? [],
        loading: false,
        error: err instanceof Error ? err.message : String(err),
      })
    }
    this.afterRowsChanged()
  }

  private tick(): void {
    const now = Date.now()
    this.store.setState({ now })
    const crossed = (this.state.reminders ?? []).some((r) => !isDone(r) && r.dueAt <= now)
    if (now - this.lastReload >= RELOAD_MS || (crossed && now - this.lastReload >= 2 * TICK_MS)) {
      void this.load()
    }
  }

  private afterRowsChanged(): void {
    this.applyPendingFocus()
    const { selectedIndex } = this.state
    const next = clampListFocus(selectedIndex, this.rows.length)
    if (next !== selectedIndex) this.store.setState({ selectedIndex: next })
    const ids = new Set((this.state.reminders ?? []).map((r) => r.id))
    if (this.state.checked.some((id) => !ids.has(id))) {
      this.store.setState({ checked: this.state.checked.filter((id) => ids.has(id)) })
    }
    window.core?.shell?.refreshShellActions()
  }

  // ── Query, deeplink & selection ─────────────────────────────────────────────

  setQuery(query: string): void {
    const edit = this.state.edit
    if (edit) {
      const key = edit.field === 0 ? 'text' : 'when'
      if (edit[key] !== query) this.store.setState({ edit: { ...edit, [key]: query } })
      window.core?.shell?.refreshShellActions()
      return
    }
    if (query === this.state.query) return
    this.store.setState({ query, selectedIndex: releaseListFocus(this.state.selectedIndex) })
    window.core?.shell?.refreshShellActions()
  }

  /** `nuxy://com.nuxy.reminders/reminder/<id>` (notification click) → select that reminder. */
  applyDeeplink(path: string): boolean {
    if (path === this.appliedDeeplink) return true
    this.appliedDeeplink = path
    const m = /^reminder\/([^/?]+)/.exec(path)
    if (!m) return false
    this.pendingFocus = decodeURIComponent(m[1])
    this.applyPendingFocus()
    return true
  }

  private applyPendingFocus(): void {
    const id = this.pendingFocus
    const list = this.state.reminders
    if (!id || !list) return
    this.pendingFocus = null
    if (!list.some((r) => r.id === id)) return
    if (this.state.edit) this.closeEdit()
    let index = this.rows.findIndex((r) => r.id === id)
    if (index < 0) {
      const query = '@all'
      this.store.setState({ query })
      this.setOmniBar(query)
      index = this.rows.findIndex((r) => r.id === id)
    }
    this.setSelectedIndex(Math.max(0, index))
  }

  setSelectedIndex(index: number | ((prev: number) => number)): void {
    const prev = this.state.selectedIndex
    const raw = typeof index === 'function' ? index(prev) : index
    const next = Math.min(Math.max(raw, OMNIBAR_INDEX), this.rows.length - 1)
    syncOmniBarFocus(prev, next)
    this.store.setState({ selectedIndex: next })
    window.core?.shell?.refreshShellActions()
  }

  private setChecked(ids: string[]): void {
    this.store.setState({ checked: ids })
    window.core?.shell?.refreshShellActions()
  }

  toggleChecked(id: string): void {
    const { checked } = this.state
    this.setChecked(checked.includes(id) ? checked.filter((x) => x !== id) : [...checked, id])
  }

  private toggleCurrent(): void {
    const row = this.selected
    if (!row) return
    this.toggleChecked(row.id)
    this.setSelectedIndex((i) => i + 1)
  }

  /** Ctrl+A: check every visible row; if all already are, uncheck them. */
  toggleAll(): void {
    const visible = this.rows.map((r) => r.id)
    const all = visible.length > 0 && visible.every((id) => this.isChecked(id))
    this.setChecked(
      all
        ? this.state.checked.filter((id) => !visible.includes(id))
        : [...new Set([...this.state.checked, ...visible])]
    )
  }

  clearChecked(): void {
    this.setChecked([])
  }

  // ── Edit form (the omnibar edits the active field) ──────────────────────────

  private setOmniBar(value: string): void {
    window.core?.shell?.controlOmniBar?.({ type: 'set', value })
  }

  startEdit(): void {
    const row = this.selected
    if (!row) return
    const when = row.repeat
      ? formatRepeatInput(row.repeat)
      : formatWhenInput(isDone(row) ? Math.max(row.dueAt, Date.now() + 10 * 60_000) : row.dueAt)
    this.store.setState({
      edit: {
        id: row.id,
        field: 0,
        text: row.text,
        when,
        initialWhen: isDone(row) ? '' : when,
        savedQuery: this.state.query,
      },
    })
    // The form's fields live in the omnibar: give it focus back while editing.
    window.core?.shell?.controlOmniBar?.('show')
    this.setOmniBar(row.text)
    window.core?.shell?.refreshShellActions()
  }

  moveField(delta: number): void {
    const edit = this.state.edit
    if (!edit) return
    const field = (delta > 0 ? 1 : 0) as 0 | 1
    if (field === edit.field) return
    this.store.setState({ edit: { ...edit, field } })
    this.setOmniBar(field === 0 ? edit.text : edit.when)
    window.core?.shell?.refreshShellActions()
  }

  closeEdit(): void {
    const edit = this.state.edit
    if (!edit) return
    this.store.setState({ edit: null, query: edit.savedQuery })
    this.setOmniBar(edit.savedQuery)
    // Back to the row that was edited: the list has focus again.
    if (listHasFocus(this.state.selectedIndex)) window.core?.shell?.controlOmniBar?.('hide')
    window.core?.shell?.refreshShellActions()
  }

  async saveEdit(): Promise<void> {
    const edit = this.state.edit
    if (!edit) return
    const payload: { id: string; text: string; when?: string } = {
      id: edit.id,
      text: edit.text.trim(),
    }
    if (edit.when.trim() !== edit.initialWhen.trim()) {
      if (!this.whenPreview) {
        window.UI?.toast?.(this.t.t('form.invalid'), { type: 'error' })
        return
      }
      payload.when = edit.when
    }
    try {
      await invoke('update', payload)
      this.closeEdit()
      window.UI?.toast?.(this.t.t('toast.saved'), { type: 'success' })
      this.pendingFocus = edit.id
      await this.load()
    } catch (err) {
      this.toastError(err, 'update')
    }
  }

  // ── Mutations ───────────────────────────────────────────────────────────────

  private toastError(err: unknown, context: string): void {
    logCaughtError(EXT_ID, err, context)
    window.UI?.toast?.(err instanceof Error ? err.message : String(err), { type: 'error' })
  }

  /** Creates the reminder typed in the omnibar, keeping any filter tokens. */
  async createFromQuery(): Promise<void> {
    if (!this.candidate) return
    try {
      const res = await invoke<CreateResult>('create', { text: this.parsed.text })
      const tokens = tokenizeQuery(this.state.query)
        .filter((tok) => tok.kind !== 'text')
        .map((tok) => tok.raw)
        .join(' ')
      this.setOmniBar(tokens)
      this.store.setState({ query: tokens })
      window.UI?.toast?.(this.t.t('toast.created', { time: this.describeWhen(res.reminder) }), {
        type: 'success',
      })
      this.pendingFocus = res.reminder.id
      await this.load()
    } catch (err) {
      this.toastError(err, 'create')
    }
  }

  async deleteTargets(): Promise<void> {
    const ids = this.targets.map((r) => r.id)
    if (!ids.length) return
    try {
      const { removed } = await invoke<{ removed: number }>('delete', { ids })
      window.UI?.toast?.(this.t.t('toast.deleted', { count: removed }, removed), {
        type: 'success',
      })
      this.clearChecked()
      await this.load()
    } catch (err) {
      this.toastError(err, 'delete')
    }
  }

  async snoozeTargets(minutes: number): Promise<void> {
    const ids = this.targets.map((r) => r.id)
    if (!ids.length) return
    try {
      const res = await invoke<ListResult>('snooze', { ids, minutes })
      const count = res.reminders.length
      window.UI?.toast?.(this.t.t('toast.snoozed', { count }, count), { type: 'success' })
      this.clearChecked()
      await this.load()
    } catch (err) {
      this.toastError(err, 'snooze')
    }
  }

  async clearDone(): Promise<void> {
    try {
      const { removed } = await invoke<{ removed: number }>('clearDone')
      window.UI?.toast?.(this.t.t('toast.cleared', { count: removed }, removed), {
        type: 'success',
      })
      await this.load()
    } catch (err) {
      this.toastError(err, 'clearDone')
    }
  }

  /** Enter: save the form, edit the focused row, or create the typed reminder. */
  async primaryAction(): Promise<void> {
    if (this.state.edit) return this.saveEdit()
    if (this.candidate && !listHasFocus(this.state.selectedIndex)) return this.createFromQuery()
    if (this.selected) this.startEdit()
  }

  private primaryLabel(): string {
    const t = this.t.t
    if (this.state.edit) return t('actions.save')
    if (this.candidate && !listHasFocus(this.state.selectedIndex)) return t('actions.create')
    return t('actions.edit')
  }

  // ── Shell actions ───────────────────────────────────────────────────────────

  private tokenAction(id: string, label: string, token: string): ShellAction {
    const active = hasToken(this.listQuery, token)
    return {
      id,
      label: `${label} · ${token}`,
      checked: active,
      showInMenu: true,
      handler: () => this.setOmniBar(applyToken(this.listQuery, token)),
    }
  }

  private menus(): ShellAction[] {
    const t = this.t.t
    const editing = this.state.edit !== null
    const targets = this.targets.length
    const doneCount = (this.state.reminders ?? []).filter(isDone).length
    if (editing) return []
    return [
      {
        id: 'reminders-show',
        label: t('menu.show'),
        section: 'filters',
        showInMenu: true,
        children: [
          ...STATE_FILTERS.map((s) =>
            this.tokenAction(`reminders-show-${s}`, t(`menu.states.${s}`), `@${s}`)
          ),
          this.tokenAction('reminders-show-today', t('menu.states.today'), '@today'),
        ],
      },
      {
        id: 'reminders-sort',
        label: t('menu.sort'),
        section: 'filters',
        showInMenu: true,
        children: SORTS.map((s) =>
          this.tokenAction(`reminders-sort-${s}`, t(`menu.sorts.${s}`), `@sort:${s}`)
        ),
      },
      {
        id: 'reminders-clear-filters',
        label: t('menu.clear'),
        section: 'filters',
        showInMenu: true,
        handler: () => this.setOmniBar(removeToken(this.listQuery, 'all')),
      },
      {
        id: 'reminders-snooze',
        label: t('menu.snooze'),
        section: 'actions',
        showInMenu: targets > 0,
        activeOn: () => this.targets.length > 0,
        children: SNOOZE_OPTIONS.map((m) => ({
          id: `reminders-snooze-${m}`,
          label: t('menu.snoozeMin', { count: m }),
          showInMenu: true,
          handler: () => void this.snoozeTargets(m),
        })),
      },
      {
        id: 'reminders-clear-done',
        label: t('menu.clearDone'),
        section: 'actions',
        showInMenu: doneCount > 0,
        activeOn: () => (this.state.reminders ?? []).some(isDone),
        handler: () => void this.clearDone(),
      },
    ]
  }

  /** List keys (Space, Delete, Ctrl+A…) act on rows only while the list has focus. */
  private get listKeysActive(): boolean {
    return listHasFocus(this.state.selectedIndex)
  }

  getKeyActions(): ShellAction[] {
    const t = this.t.t
    const { edit, checked } = this.state
    const editing = edit !== null
    const count = this.rows.length
    const deleteCount = this.targets.length
    const listMode = () => !this.state.edit
    const onRows = () => listMode() && this.listKeysActive

    return [
      pairedKeyAction({
        id: 'reminders-navigate',
        label: editing ? t('actions.field') : t('actions.navigate'),
        allowRepeat: true,
        activeOn: () =>
          this.state.edit ? true : this.rows.length > 0 && !this.state.detailFocused,
        negative: () =>
          this.state.edit ? this.moveField(-1) : this.setSelectedIndex((i) => i - 1),
        positive: () => (this.state.edit ? this.moveField(1) : this.setSelectedIndex((i) => i + 1)),
      }),
      // Before reminders-escape: while the detail has focus, Esc returns to the list.
      ...this.detailPanel.actions(
        'reminders-detail',
        {
          scroll: t('actions.scrollDetail'),
          focus: t('actions.focusDetail'),
          back: t('actions.focusList'),
          breadcrumb: [this.selected?.text ?? ''],
        },
        // Enter already acts on the reminder: only → enters the panel.
        {
          focusable: true,
          enabled: () => listMode() && this.selected !== null,
          enterFocuses: false,
        }
      ),
      {
        id: 'reminders-primary',
        key: 'Enter',
        label: this.primaryLabel(),
        hint: '↵',
        activeOn: () =>
          this.state.edit !== null || this.candidate !== null || this.selected !== null,
        handler: () => void this.primaryAction(),
      },
      {
        id: 'reminders-toggle',
        key: ' ',
        label: t('actions.toggle'),
        hint: 'Space',
        activeOn: () => listMode() && this.listKeysActive && this.selected !== null,
        handler: () => this.toggleCurrent(),
      },
      {
        id: 'reminders-select-all',
        key: 'a',
        modifiers: ['ctrl'],
        label: t('actions.selectAll'),
        section: 'actions',
        showInMenu: !editing && count > 0,
        activeOn: () => onRows() && this.rows.length > 0,
        handler: () => this.toggleAll(),
      },
      {
        id: 'reminders-delete',
        key: 'Delete',
        label: checked.length
          ? t('actions.deleteMany', { count: deleteCount }, deleteCount)
          : t('actions.delete'),
        hint: 'Del',
        trigger: 'hold',
        section: 'actions',
        showInMenu: !editing && deleteCount > 0,
        activeOn: () => onRows() && this.targets.length > 0,
        menuActiveOn: () => listMode() && this.targets.length > 0,
        // Act on keyup, so a still-held Delete does not repeat into the next view.
        handler: () => {
          void waitForKeyRelease('Delete', KEY_RELEASE_TIMEOUT_MS).then(() => this.deleteTargets())
        },
      },
      {
        // Keeps the shell from leaving the tool when a form field is emptied; the
        // field already mirrors the (empty) omnibar, so there is nothing to do.
        id: 'reminders-edit-backspace',
        key: 'Backspace',
        label: '',
        activeOn: () => this.state.edit !== null,
        handler: () => {},
      },
      {
        id: 'reminders-escape',
        key: 'Escape',
        label: editing ? t('actions.cancel') : t('actions.clearSelection'),
        breadcrumb: [
          editing
            ? t('form.editTitle')
            : t('summary.selected', { count: this.state.checked.length }),
        ],
        hint: 'Esc',
        activeOn: () => this.state.edit !== null || this.state.checked.length > 0,
        handler: () => (this.state.edit ? this.closeEdit() : this.clearChecked()),
      },
      {
        id: 'reminders-refresh',
        key: 'r',
        modifiers: ['ctrl'],
        label: t('actions.refresh'),
        section: 'actions',
        showInMenu: !editing,
        activeOn: listMode,
        handler: () => void this.load(),
      },
      ...this.menus(),
    ]
  }
}
