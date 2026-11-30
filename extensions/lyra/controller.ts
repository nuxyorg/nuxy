import type { ShellAction } from '@nuxyorg/core'
import { logCaughtError } from '@nuxyorg/core'
import { BaseExtensionController, setToolSearchPlaceholder } from '@nuxyorg/extension-sdk'
import type { LyraCommand, LyraState, LyricWord } from './types.ts'
import { lineIndexAt, positionAt } from './utils/sync.ts'
import { EXT_ID, invoke } from './utils/ipc.ts'

/** Backend state refresh. */
export const RELOAD_MS = 1000
/** Repaint while words fill (~30 fps). */
export const FRAME_MS = 33

export interface LyraViewState {
  data: LyraState | null
  error: string | null
  now: number
  /** Ctrl+P player picker open. */
  playerPicker: boolean
  playerPickerIndex: number
}

/** `m:ss`. */
export function formatTime(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

export class LyraController extends BaseExtensionController<LyraViewState> {
  private frameTimer: ReturnType<typeof setInterval> | null = null
  private reloadTimer: ReturnType<typeof setInterval> | null = null
  private generation = 0
  /** Wired by the tool view for Spec 11 follow-scroll resume. */
  resumeFollow: (() => void) | null = null
  /** Wired by the tool view for manual lyric scroll (↑/↓/Page). */
  scrollLyrics: ((delta: 'line-up' | 'line-down' | 'page-up' | 'page-down') => void) | null = null

  constructor(onUpdate: () => void) {
    super(
      EXT_ID,
      { data: null, error: null, now: Date.now(), playerPicker: false, playerPickerIndex: 0 },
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
    this.reloadTimer = setInterval(() => void this.load(), RELOAD_MS)
    this.frameTimer = setInterval(() => this.frame(), FRAME_MS)
    void this.load()
  }

  disconnect(): void {
    if (this.reloadTimer) clearInterval(this.reloadTimer)
    if (this.frameTimer) clearInterval(this.frameTimer)
    this.reloadTimer = this.frameTimer = null
    this.generation++
    this.cleanups.forEach((fn) => fn())
    this.cleanups = []
    this.t.destroy()
  }

  // ── Derived ─────────────────────────────────────────────────────────────────

  /** Track position + lyrics offset (the lyrics clock), or null. */
  get position(): number | null {
    const d = this.state.data
    if (!d?.track) return null
    const pos = positionAt(d.track, this.state.now)
    return pos === null ? null : pos + d.offsetMs
  }

  get activeIndex(): number {
    const d = this.state.data
    const pos = this.position
    if (!d || pos === null || d.status !== 'synced') return -1
    return lineIndexAt(d.lines, pos)
  }

  /** 0–1 fill of a word on the lyrics clock. */
  fill(word: LyricWord): number {
    const pos = this.position ?? 0
    if (word.end <= word.start) return pos >= word.start ? 1 : 0
    return Math.max(0, Math.min(1, (pos - word.start) / (word.end - word.start)))
  }

  /** Display name of the followed player. */
  get playerName(): string {
    const d = this.state.data
    return d?.players.find((p) => p.source === d.selected)?.name ?? ''
  }

  get hasTrack(): boolean {
    return !!this.state.data?.track
  }

  // ── Actions ─────────────────────────────────────────────────────────────────

  private frame(): void {
    const d = this.state.data
    if (!d?.track?.playing) return
    this.store.setState({ ...this.state, now: Date.now() })
  }

  async load(): Promise<void> {
    const gen = this.generation
    try {
      const data = await invoke<LyraState>('state')
      if (gen !== this.generation) return
      this.store.setState({ data, error: null, now: Date.now() })
      window.core?.shell?.refreshShellActions?.()
    } catch (err) {
      if (gen !== this.generation) return
      logCaughtError('lyra', err)
      this.store.setState({ ...this.state, error: this.t.t('errors.load') })
    }
  }

  async command(command: LyraCommand): Promise<void> {
    try {
      await invoke<boolean>('control', { command })
      setTimeout(() => void this.load(), 250)
    } catch (err) {
      logCaughtError('lyra', err)
      this.store.setState({ ...this.state, error: this.t.t('errors.control') })
    }
  }

  /** Spec 11 — volume nudge for HA players (MPRIS volume is not exposed). */
  async nudgeVolume(delta: number): Promise<void> {
    const source = this.state.data?.selected
    if (!source?.startsWith('ha:')) return
    try {
      await invoke<boolean>('volume', { delta })
      setTimeout(() => void this.load(), 250)
    } catch (err) {
      logCaughtError('lyra', err)
    }
  }

  async selectPlayer(step: 1 | -1): Promise<void> {
    try {
      await invoke<string | null>('selectPlayer', { step })
      await this.load()
    } catch (err) {
      logCaughtError('lyra', err)
    }
  }

  /** Select by MPRIS/HA source id (Spec 11 picker / open-tool context). */
  async selectPlayerSource(source: string): Promise<void> {
    if (!source.trim()) return
    try {
      await invoke<string | null>('selectPlayer', { source: source.trim() })
      this.store.setState({ playerPicker: false, playerPickerIndex: 0 })
      await this.load()
    } catch (err) {
      logCaughtError('lyra', err)
    }
  }

  /** Prefer `ha:…` / entity id from HA's L key or open-tool query. */
  applyPlayerHint(hint: string): void {
    const q = hint.trim()
    if (!q) return
    void this.selectPlayerSource(q.startsWith('ha:') || q.includes('.') ? q : q)
  }

  togglePlayerPicker(): void {
    const open = !this.state.playerPicker
    const players = this.state.data?.players ?? []
    const selected = this.state.data?.selected
    const idx = Math.max(
      0,
      players.findIndex((p) => p.source === selected)
    )
    this.store.setState({ playerPicker: open, playerPickerIndex: idx >= 0 ? idx : 0 })
    window.core?.shell?.refreshShellActions?.()
  }

  nudgePlayerPicker(delta: number): void {
    if (!this.state.playerPicker) return
    const n = this.state.data?.players.length ?? 0
    if (!n) return
    this.store.setState({
      playerPickerIndex: Math.max(0, Math.min(n - 1, this.state.playerPickerIndex + delta)),
    })
  }

  confirmPlayerPicker(): void {
    if (!this.state.playerPicker) return
    const p = this.state.data?.players[this.state.playerPickerIndex]
    if (p) void this.selectPlayerSource(p.source)
    else this.store.setState({ playerPicker: false })
  }

  async toggleIsland(): Promise<void> {
    try {
      const island = await invoke<boolean>('toggleIsland')
      const d = this.state.data
      if (d) this.store.setState({ ...this.state, data: { ...d, island } })
      window.core?.shell?.refreshShellActions?.()
    } catch (err) {
      logCaughtError('lyra', err)
    }
  }

  getKeyActions(): ShellAction[] {
    const t = this.t.t
    const playing = !!this.state.data?.track?.playing
    const hasTrack = () => this.hasTrack
    const severalPlayers = () => (this.state.data?.players.length ?? 0) > 1
    const picker = () => this.state.playerPicker
    return [
      {
        id: 'lyra-picker',
        key: 'p',
        modifiers: ['ctrl'],
        label: t('actions.players'),
        hint: ['Ctrl', 'P'],
        section: 'actions',
        showInMenu: true,
        activeOn: () => (this.state.data?.players.length ?? 0) > 0,
        handler: () => this.togglePlayerPicker(),
      },
      {
        id: 'lyra-picker-nav',
        label: t('actions.players'),
        hint: ['↑', '↓'],
        activeOn: picker,
        children: [
          {
            id: 'lyra-picker-up',
            key: 'ArrowUp',
            label: '',
            handler: () => this.nudgePlayerPicker(-1),
          },
          {
            id: 'lyra-picker-down',
            key: 'ArrowDown',
            label: '',
            handler: () => this.nudgePlayerPicker(1),
          },
        ],
      },
      {
        id: 'lyra-picker-confirm',
        key: 'Enter',
        label: t('actions.selectPlayer'),
        hint: '↵',
        activeOn: picker,
        handler: () => this.confirmPlayerPicker(),
      },
      {
        id: 'lyra-picker-esc',
        key: 'Escape',
        label: t('actions.closePlayers'),
        breadcrumb: [t('actions.players')],
        hint: 'Esc',
        activeOn: picker,
        handler: () => this.store.setState({ playerPicker: false }),
      },
      {
        id: 'lyra-toggle',
        key: 'Enter',
        label: playing ? t('actions.pause') : t('actions.play'),
        hint: '↵',
        activeOn: () => hasTrack() && !picker(),
        handler: () => void this.command('playPause'),
      },
      {
        id: 'lyra-previous',
        key: 'ArrowLeft',
        modifiers: ['ctrl'],
        label: t('actions.previous'),
        hint: ['Ctrl', '←'],
        section: 'actions',
        showInMenu: true,
        activeOn: hasTrack,
        handler: () => void this.command('previous'),
      },
      {
        id: 'lyra-next',
        key: 'ArrowRight',
        modifiers: ['ctrl'],
        label: t('actions.next'),
        hint: ['Ctrl', '→'],
        section: 'actions',
        showInMenu: true,
        activeOn: hasTrack,
        handler: () => void this.command('next'),
      },
      {
        id: 'lyra-player-previous',
        key: 'ArrowUp',
        modifiers: ['ctrl'],
        label: t('actions.previousPlayer'),
        hint: ['Ctrl', '↑↓'],
        section: 'actions',
        showInMenu: true,
        activeOn: () => severalPlayers() && !picker(),
        handler: () => void this.selectPlayer(-1),
      },
      {
        id: 'lyra-player-next',
        key: 'ArrowDown',
        modifiers: ['ctrl'],
        label: t('actions.nextPlayer'),
        section: 'actions',
        showInMenu: true,
        activeOn: () => severalPlayers() && !picker(),
        handler: () => void this.selectPlayer(1),
      },
      {
        id: 'lyra-volume-up',
        key: 'ArrowUp',
        modifiers: ['ctrl', 'shift'] as ('ctrl' | 'shift')[],
        label: t('actions.volumeUp'),
        hint: ['Ctrl', '⇧', '↑'],
        section: 'actions',
        showInMenu: true,
        activeOn: () => !!this.state.data?.selected?.startsWith('ha:') && !picker(),
        handler: () => void this.nudgeVolume(0.05),
      },
      {
        id: 'lyra-volume-down',
        key: 'ArrowDown',
        modifiers: ['ctrl', 'shift'] as ('ctrl' | 'shift')[],
        label: t('actions.volumeDown'),
        hint: ['Ctrl', '⇧', '↓'],
        section: 'actions',
        showInMenu: true,
        activeOn: () => !!this.state.data?.selected?.startsWith('ha:') && !picker(),
        handler: () => void this.nudgeVolume(-0.05),
      },
      {
        id: 'lyra-island',
        key: 'i',
        modifiers: ['ctrl'],
        label: this.state.data?.island === false ? t('actions.islandOn') : t('actions.islandOff'),
        section: 'actions',
        showInMenu: true,
        handler: () => void this.toggleIsland(),
      },
      {
        id: 'lyra-scroll',
        label: t('actions.scroll'),
        hint: ['↑', '↓'],
        activeOn: () => !!this.scrollLyrics && !picker() && this.hasTrack,
        children: [
          {
            id: 'lyra-scroll-up',
            key: 'ArrowUp',
            label: '',
            allowRepeat: true,
            handler: () => this.scrollLyrics?.('line-up'),
          },
          {
            id: 'lyra-scroll-down',
            key: 'ArrowDown',
            label: '',
            allowRepeat: true,
            handler: () => this.scrollLyrics?.('line-down'),
          },
          {
            id: 'lyra-scroll-page-up',
            key: 'PageUp',
            label: '',
            allowRepeat: true,
            handler: () => this.scrollLyrics?.('page-up'),
          },
          {
            id: 'lyra-scroll-page-down',
            key: 'PageDown',
            label: '',
            allowRepeat: true,
            handler: () => this.scrollLyrics?.('page-down'),
          },
        ],
      },
      {
        id: 'lyra-follow',
        key: '.',
        label: t('actions.follow'),
        hint: '.',
        activeOn: () => !!this.resumeFollow,
        handler: () => this.resumeFollow?.(),
      },
      {
        id: 'lyra-follow-home',
        key: 'Home',
        label: t('actions.follow'),
        hint: 'Home',
        activeOn: () => !!this.resumeFollow,
        handler: () => this.resumeFollow?.(),
      },
    ]
  }
}
