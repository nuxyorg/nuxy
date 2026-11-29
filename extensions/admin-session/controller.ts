import type { ElevateStatus, ShellAction } from '@nuxyorg/core'
import { ELEVATE_MAX_MINUTES, logCaughtError } from '@nuxyorg/core'
import { BaseExtensionController, setToolSearchPlaceholder } from '@nuxyorg/extension-sdk'
import type { StateResult } from './types.ts'
import { parseMinutes } from './utils/parse.ts'
import { EXT_ID, invoke } from './utils/ipc.ts'
import { DetailPanel } from '../shared/detail-panel.ts'

export const TICK_MS = 250
/** Lengths ↑/↓ step through, in minutes. */
export const STEPS = [1, 5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240] as const
/** Background reload while the tool is open (the session can also end elsewhere). */
export const RELOAD_MS = 5_000

export interface AdminSessionViewState {
  query: string
  session: ElevateStatus | null
  defaultMinutes: number
  busy: boolean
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

export class AdminSessionController extends BaseExtensionController<AdminSessionViewState> {
  /** Right panel: never takes focus (↑↓ change the length). */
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
      {
        query: '',
        session: null,
        defaultMinutes: 15,
        busy: false,
        error: null,
        now: Date.now(),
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

  // ── Derived ─────────────────────────────────────────────────────────────────

  get active(): boolean {
    return !!this.state.session?.active
  }

  /** Length the next Enter uses: the typed one, else the default; null when the text is junk. */
  get minutes(): number | null {
    const q = this.state.query.trim()
    return q ? parseMinutes(q) : this.state.defaultMinutes
  }

  get maxMinutes(): number {
    return ELEVATE_MAX_MINUTES
  }

  get remainingMs(): number {
    const s = this.state.session
    return s?.active && s.expiresAt !== null ? Math.max(0, s.expiresAt - this.state.now) : 0
  }

  /** Countdown while open; the chosen length while locked (`--:--` when the text is junk). */
  get clock(): string {
    if (this.active) return formatClock(this.remainingMs)
    const m = this.minutes
    return m === null ? '--:--' : formatClock(m * 60_000)
  }

  /** Time left as a share of the whole session, 0…100 (the ring drains). */
  get percent(): number {
    const s = this.state.session
    if (!s?.active || s.startedAt === null || s.expiresAt === null) return 0
    const total = s.expiresAt - s.startedAt
    return total > 0 ? Math.round((this.remainingMs / total) * 100) : 0
  }

  /** Local `HH:mm` of the end; while locked, of the end if unlocked now. */
  get endsAt(): string {
    const m = this.minutes
    const at = this.active
      ? this.state.session?.expiresAt
      : m !== null
        ? this.state.now + m * 60_000
        : null
    if (!at) return ''
    const d = new Date(at)
    const pad = (n: number) => String(n).padStart(2, '0')
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`
  }

  // ── Loading ─────────────────────────────────────────────────────────────────

  private apply(res: StateResult): void {
    this.store.setState({
      session: res.session,
      defaultMinutes: res.defaultMinutes,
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
    const s = this.state.session
    const ended = !!s?.active && s.expiresAt !== null && s.expiresAt <= now
    const since = now - this.lastReload
    if (!this.state.busy && (since >= RELOAD_MS || (ended && since >= 1000))) void this.load()
  }

  setQuery(query: string): void {
    if (query === this.state.query) return
    this.store.setState({ query })
    window.core?.shell?.refreshShellActions()
  }

  // ── Mutations ───────────────────────────────────────────────────────────────

  private async run(channel: string, payload?: unknown): Promise<boolean> {
    this.store.setState({ busy: true })
    window.core?.shell?.refreshShellActions()
    try {
      const res = await invoke<StateResult>(channel, payload)
      this.generation++
      this.lastReload = Date.now()
      this.apply(res)
      return true
    } catch (err) {
      logCaughtError(EXT_ID, err, channel)
      window.UI?.toast?.(err instanceof Error ? err.message : String(err), { type: 'error' })
      return false
    } finally {
      this.store.setState({ busy: false })
      window.core?.shell?.refreshShellActions()
    }
  }

  /** Enter: open the session (asks for the password) or set a new length for the open one. */
  async start(): Promise<void> {
    const minutes = this.minutes
    if (minutes === null) return
    const ok = await this.run('start', { minutes })
    if (ok && this.state.query) {
      window.core?.shell?.controlOmniBar?.({ type: 'set', value: '' })
      this.store.setState({ query: '' })
    }
  }

  /** Next / previous common length from the current one, or null at the end. */
  stepTarget(dir: 1 | -1): number | null {
    const cur = this.minutes ?? this.state.defaultMinutes
    const next = dir > 0 ? STEPS.find((s) => s > cur) : [...STEPS].reverse().find((s) => s < cur)
    return next ?? null
  }

  /** ↑/↓: writes the next common length into the omnibar (the typed text stays the source). */
  step(dir: 1 | -1): void {
    const next = this.stepTarget(dir)
    if (next === null) return
    const value = String(next)
    window.core?.shell?.controlOmniBar?.({ type: 'set', value })
    this.setQuery(value)
  }

  async stop(): Promise<void> {
    await this.run('stop')
  }

  // ── Shell actions ───────────────────────────────────────────────────────────

  getKeyActions(): ShellAction[] {
    const t = this.t.t
    const minutes = this.minutes ?? 0
    const ready = () => this.state.session !== null && !this.state.busy
    return [
      {
        id: 'admin-session-primary',
        key: 'Enter',
        label: t(this.active ? 'actions.extend' : 'actions.start', { minutes }),
        hint: '↵',
        activeOn: () => ready() && this.minutes !== null,
        handler: () => void this.start(),
      },
      {
        id: 'admin-session-step-up',
        key: 'ArrowUp',
        label: t('actions.adjust'),
        hint: '↑↓',
        allowRepeat: true,
        activeOn: () => this.stepTarget(1) !== null,
        handler: () => this.step(1),
      },
      {
        id: 'admin-session-step-down',
        key: 'ArrowDown',
        label: '',
        allowRepeat: true,
        activeOn: () => this.stepTarget(-1) !== null,
        handler: () => this.step(-1),
      },
      {
        id: 'admin-session-stop',
        key: 'd',
        modifiers: ['ctrl'],
        label: t('actions.stop'),
        section: 'actions',
        showInMenu: this.active,
        activeOn: () => ready() && this.active,
        handler: () => void this.stop(),
      },
    ]
  }
}
