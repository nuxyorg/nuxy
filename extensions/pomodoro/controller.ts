import type { ShellAction } from '@nuxyorg/core'
import { formatDuration, logCaughtError } from '@nuxyorg/core'
import { BaseExtensionController, setToolSearchPlaceholder } from '@nuxyorg/extension-sdk'
import type { Durations, HistoryEntry, PomodoroState, StateResult } from './types.ts'
import { progress, remaining } from './utils/timer.ts'
import { EXT_ID, invoke } from './utils/ipc.ts'
import { DetailPanel } from '../shared/detail-panel.ts'

export const TICK_MS = 250
/** Background reload while the tool is open (sessions also change from the island). */
export const RELOAD_MS = 10_000

export interface PomodoroViewState {
  query: string
  timer: PomodoroState | null
  durations: Durations | null
  error: string | null
  now: number
}

/** `mm:ss`, or `h:mm:ss` from an hour up; seconds round up so 0 shows only at the end. */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`
}

/** Local `HH:mm`. */
function clockTime(at: number): string {
  const d = new Date(at)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export class PomodoroController extends BaseExtensionController<PomodoroViewState> {
  /** No list on the left: ↑↓ scroll the details directly, so the panel never takes focus. */
  readonly detailPanel = new DetailPanel({
    isFocused: () => false,
    setFocused: () => {},
    refresh: () => window.core?.shell?.refreshShellActions(),
  })
  private generation = 0
  private tickTimer: ReturnType<typeof setInterval> | null = null
  private lastReload = 0

  constructor(onUpdate: () => void) {
    super(
      EXT_ID,
      { query: '', timer: null, durations: null, error: null, now: Date.now() },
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

  get locale(): string {
    return this.t.locale || 'en'
  }

  // ── Derived ─────────────────────────────────────────────────────────────────

  get remainingMs(): number {
    const s = this.state.timer
    return s ? remaining(s, this.state.now) : 0
  }

  get clock(): string {
    return formatClock(this.remainingMs)
  }

  /** Elapsed share of the session, 0…100. */
  get percent(): number {
    const s = this.state.timer
    return s ? Math.round(progress(s, this.state.now) * 100) : 0
  }

  /** Task the next start uses: the typed text, else the current one. */
  get taskPreview(): string {
    return this.state.query.trim()
  }

  /** 1-based focus session within the current round. */
  get round(): number {
    const s = this.state.timer
    const every = this.state.durations?.longBreakEvery ?? 4
    if (!s) return 1
    return s.phase === 'work' ? (s.completed % every) + 1 : Math.max(1, s.completed)
  }

  get focusToday(): string {
    const ms = this.state.timer?.today.focusMs ?? 0
    return ms > 0 ? formatDuration(ms, this.locale) : '0'
  }

  /** Exact length, `1m 5s` / `25m` / `40s` (locale units). */
  private elapsed(ms: number): string {
    const t = this.t.t
    const total = Math.round(ms / 1000)
    const m = Math.floor(total / 60)
    const s = total % 60
    if (m === 0) return t('history.seconds', { s })
    return s === 0 ? t('history.minutes', { m }) : t('history.minutesSeconds', { m, s })
  }

  /** `state.history` as properties-panel rows, newest first. */
  get historyRows(): Array<{ label: string; value: string }> {
    const t = this.t.t
    const history: HistoryEntry[] = this.state.timer?.history ?? []
    return history.map((h) => {
      const parts = [this.elapsed(h.ms)]
      if (h.skipped) parts.push(t('history.skipped'))
      if (h.task) parts.push(h.task)
      return {
        label: `${clockTime(h.endedAt)} · ${t(`phase.${h.phase}`)}`,
        value: parts.join(' · '),
      }
    })
  }

  /** Something to reset: a session in progress, a break, or a partial round. */
  private get resettable(): boolean {
    const s = this.state.timer
    return !!s && (s.status !== 'idle' || s.phase !== 'work' || s.completed > 0)
  }

  // ── Loading ─────────────────────────────────────────────────────────────────

  private apply(res: StateResult): void {
    this.store.setState({
      timer: res.state,
      durations: res.durations,
      error: null,
      now: Date.now(),
    })
    window.core?.shell?.refreshShellActions()
  }

  async load(): Promise<void> {
    const generation = ++this.generation
    this.lastReload = Date.now()
    try {
      const res = await invoke<StateResult>('state')
      if (generation !== this.generation) return
      this.apply(res)
    } catch (err) {
      if (generation !== this.generation) return
      this.store.setState({ error: err instanceof Error ? err.message : String(err) })
    }
  }

  private tick(): void {
    const now = Date.now()
    this.store.setState({ now })
    const s = this.state.timer
    const ended = s?.status === 'running' && s.endsAt !== null && s.endsAt <= now
    const since = now - this.lastReload
    if (since >= RELOAD_MS || (ended && since >= 1000)) void this.load()
  }

  setQuery(query: string): void {
    if (query === this.state.query) return
    this.store.setState({ query })
  }

  // ── Mutations ───────────────────────────────────────────────────────────────

  private async run(channel: string, payload?: unknown): Promise<void> {
    try {
      const res = await invoke<StateResult>(channel, payload)
      this.generation++
      this.lastReload = Date.now()
      this.apply(res)
    } catch (err) {
      logCaughtError(EXT_ID, err, channel)
      window.UI?.toast?.(err instanceof Error ? err.message : String(err), { type: 'error' })
    }
  }

  /** Enter: start (with the typed task), pause or resume. */
  async primary(): Promise<void> {
    const s = this.state.timer
    if (!s) return
    if (s.status !== 'idle') return this.run('toggle')
    const task = this.taskPreview
    await this.run('start', task ? { task } : {})
    if (task) {
      window.core?.shell?.controlOmniBar?.({ type: 'set', value: '' })
      this.store.setState({ query: '' })
    }
  }

  private primaryLabel(): string {
    const t = this.t.t
    const s = this.state.timer
    if (s?.status === 'running') return t('actions.pause')
    if (s?.status === 'paused') return t('actions.resume')
    return s && s.phase !== 'work' ? t('actions.startBreak') : t('actions.start')
  }

  // ── Shell actions ───────────────────────────────────────────────────────────

  getKeyActions(): ShellAction[] {
    const t = this.t.t
    const s = this.state.timer
    const loaded = () => this.state.timer !== null
    return [
      {
        id: 'pomodoro-primary',
        key: 'Enter',
        label: this.primaryLabel(),
        hint: '↵',
        activeOn: loaded,
        handler: () => void this.primary(),
      },
      ...this.detailPanel.actions(
        'pomodoro-detail',
        { scroll: t('actions.scrollDetail'), focus: '', back: '', breadcrumb: [] },
        { focusable: false, enabled: loaded }
      ),
      {
        id: 'pomodoro-skip',
        key: 'n',
        modifiers: ['ctrl'],
        label: s && s.phase !== 'work' ? t('actions.skipBreak') : t('actions.skip'),
        section: 'actions',
        showInMenu: !!s,
        activeOn: loaded,
        handler: () => void this.run('skip'),
      },
      {
        id: 'pomodoro-reset',
        // Ctrl+K only: rare and not undoable; plain Delete keeps editing the omnibar.
        label: t('actions.reset'),
        section: 'actions',
        showInMenu: this.resettable,
        activeOn: () => this.resettable,
        handler: () => void this.run('reset'),
      },
    ]
  }
}
