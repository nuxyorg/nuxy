import type { ShellAction } from '@nuxyorg/core'
import { applyToken, hasToken, logCaughtError, removeToken, waitForKeyRelease } from '@nuxyorg/core'
import { BaseExtensionController, setToolSearchPlaceholder } from '@nuxyorg/extension-sdk'
import { pairedKeyAction } from '../ui-default/src/hooks/paired-key-action.ts'
import {
  SECTION_TOKENS,
  type AudioDevice,
  type Dependency,
  type QuickSettingsSnapshot,
  type SectionId,
  type SettingsPage,
  type WifiDetails,
} from './types.ts'
import { buildRows, parseQsQuery, QS_TOKEN_SPEC, sectionToken, type Row } from './utils/rows.ts'
import { clampPercent, volumePercent } from './utils/wpctl.ts'
import { isValidPassword, securityKind } from './utils/nmcli.ts'
import { EXT_ID, invoke } from './utils/ipc.ts'

/** Live refresh interval while the tool is open. */
export const TICK_MS = 3000
/** Volume keys are coalesced into one `wpctl` call after this pause. */
export const VOLUME_DEBOUNCE_MS = 150
/** Wi-Fi details load after the selection rests this long. */
export const DETAIL_DEBOUNCE_MS = 150
/** Upper bound for waiting on the Delete keyup after a hold. */
export const KEY_RELEASE_TIMEOUT_MS = 3000

/** Arch packages that provide each CLI (for the Package Manager suggestion). */
const PACKAGES: Record<Dependency, string> = {
  nmcli: 'networkmanager',
  bluetoothctl: 'bluez-utils',
  wpctl: 'wireplumber',
  powerprofilesctl: 'power-profiles-daemon',
  gsettings: 'glib2',
}

const SETTINGS_PAGE: Record<SectionId, SettingsPage> = {
  toggles: 'power',
  power: 'power',
  output: 'sound',
  input: 'sound',
  wifi: 'wifi',
  bluetooth: 'bluetooth',
}

export interface PasswordForm {
  ssid: string
  security: string
  connecting: boolean
  error: string | null
}

export interface QuickSettingsState {
  query: string
  snapshot: QuickSettingsSnapshot | null
  loading: boolean
  error: string | null
  selectedIndex: number
  /** Arrow keys moved into the list: Space / ←→ / Delete act on rows. */
  listFocused: boolean
  /** Row key while its command runs. */
  busy: string | null
  /** Details of the connected Wi-Fi network (keyed by SSID). */
  wifiDetails: { ssid: string; details: WifiDetails | null } | null
  form: PasswordForm | null
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export class QuickSettingsController extends BaseExtensionController<QuickSettingsState> {
  private generation = 0
  private tick: ReturnType<typeof setInterval> | null = null
  private volumeTimer: ReturnType<typeof setTimeout> | null = null
  private pendingVolume: { id: number; percent: number } | null = null
  private detailTimer: ReturnType<typeof setTimeout> | null = null
  private rowsCache: { query: string; snapshot: QuickSettingsSnapshot | null; rows: Row[] } | null =
    null

  constructor(onUpdate: () => void) {
    super(
      EXT_ID,
      {
        query: '',
        snapshot: null,
        loading: false,
        error: null,
        selectedIndex: 0,
        listFocused: false,
        busy: null,
        wifiDetails: null,
        form: null,
      },
      onUpdate
    )
  }

  connect(): void {
    this.syncSearchPlaceholder()
    window.core?.shell?.registerShellActions(() => this.getKeyActions())
    this.cleanups.push(() => window.core?.shell?.registerShellActions(null))
    void this.loadCached()
    void this.reload(true)
    this.tick = setInterval(() => void this.reload(false), TICK_MS)
  }

  disconnect(): void {
    if (this.tick) clearInterval(this.tick)
    if (this.detailTimer) clearTimeout(this.detailTimer)
    this.tick = null
    this.detailTimer = null
    this.flushVolume()
    this.generation++
    this.cleanups.forEach((fn) => fn())
    this.cleanups = []
    this.t.destroy()
  }

  syncSearchPlaceholder(): void {
    setToolSearchPlaceholder(this.t.t, 'search.placeholder')
  }

  // ── Derived ─────────────────────────────────────────────────────────────────

  get rows(): Row[] {
    const { query, snapshot } = this.state
    if (this.rowsCache?.query === query && this.rowsCache.snapshot === snapshot) {
      return this.rowsCache.rows
    }
    const rows = snapshot ? buildRows(snapshot, parseQsQuery(query), (k) => this.t.t(k)) : []
    this.rowsCache = { query, snapshot, rows }
    return rows
  }

  get selectedRow(): Row | null {
    return this.rows[this.state.selectedIndex] ?? null
  }

  get missingPackages(): string[] {
    return (this.state.snapshot?.missing ?? []).map((d) => PACKAGES[d])
  }

  // ── Loading ─────────────────────────────────────────────────────────────────

  /**
   * Shows the backend's last snapshot at once (no loading screen → list swap on
   * open). Ignored when a fresh snapshot already arrived.
   */
  private async loadCached(): Promise<void> {
    try {
      const cached = await invoke<QuickSettingsSnapshot | null>('cached')
      if (!cached || this.state.snapshot) return
      this.store.setState({ snapshot: cached, loading: false })
      this.afterRowsChanged()
    } catch {
      // No cache: the regular load shows its loading state.
    }
  }

  /** Fetches a fresh snapshot; responses older than the latest request are dropped. */
  async reload(rescan: boolean): Promise<void> {
    const generation = ++this.generation
    if (!this.state.snapshot) this.store.setState({ loading: true })
    try {
      const snapshot = await invoke<QuickSettingsSnapshot>('state', { rescan })
      if (generation !== this.generation) return
      this.store.setState({
        snapshot: this.withPendingVolume(snapshot),
        loading: false,
        error: null,
      })
    } catch (err) {
      if (generation !== this.generation) return
      this.store.setState({ loading: false, error: message(err) })
    }
    this.afterRowsChanged()
  }

  /** Keeps an unsent volume change visible across a refresh. */
  private withPendingVolume(snapshot: QuickSettingsSnapshot): QuickSettingsSnapshot {
    const pending = this.pendingVolume
    if (!pending || !snapshot.audio) return snapshot
    const patch = (d: AudioDevice): AudioDevice =>
      d.id === pending.id ? { ...d, volume: pending.percent / 100 } : d
    return {
      ...snapshot,
      audio: { sinks: snapshot.audio.sinks.map(patch), sources: snapshot.audio.sources.map(patch) },
    }
  }

  private afterRowsChanged(): void {
    const max = Math.max(0, this.rows.length - 1)
    if (this.state.selectedIndex > max) this.store.setState({ selectedIndex: max })
    window.core?.shell?.refreshShellActions()
    this.scheduleDetails()
  }

  setQuery(query: string): void {
    if (query === this.state.query) return
    this.store.setState({ query, selectedIndex: 0, listFocused: false })
    this.afterRowsChanged()
  }

  setSelectedIndex(index: number | ((prev: number) => number)): void {
    const prev = this.state.selectedIndex
    const raw = typeof index === 'function' ? index(prev) : index
    const max = Math.max(0, this.rows.length - 1)
    const next = Math.min(Math.max(raw, 0), max)
    this.store.setState({
      selectedIndex: next,
      listFocused: true,
      form: next === prev ? this.state.form : null,
    })
    window.core?.shell?.refreshShellActions()
    this.scheduleDetails()
  }

  // ── Wi-Fi details ───────────────────────────────────────────────────────────

  private scheduleDetails(): void {
    if (this.detailTimer) clearTimeout(this.detailTimer)
    const row = this.selectedRow
    if (row?.kind !== 'wifi' || !row.network.inUse) return
    if (this.state.wifiDetails?.ssid === row.network.ssid) return
    this.detailTimer = setTimeout(() => {
      this.detailTimer = null
      void this.loadDetails(row.network.ssid)
    }, DETAIL_DEBOUNCE_MS)
  }

  private async loadDetails(ssid: string): Promise<void> {
    this.store.setState({ wifiDetails: { ssid, details: null } })
    try {
      const details = await invoke<WifiDetails | null>('wifi:details', {})
      if (this.state.wifiDetails?.ssid === ssid)
        this.store.setState({ wifiDetails: { ssid, details } })
    } catch (err) {
      logCaughtError(EXT_ID, err, 'wifi:details')
    }
  }

  // ── Actions ─────────────────────────────────────────────────────────────────

  /** Runs a command for a row, toasts failures and reloads. */
  private async runFor(
    row: Row,
    channel: string,
    payload: unknown,
    success?: string
  ): Promise<boolean> {
    if (this.state.busy) return false
    this.store.setState({ busy: row.key })
    let ok = false
    try {
      await invoke(channel, payload)
      ok = true
      if (success) window.UI?.toast?.(success, { type: 'success' })
    } catch (err) {
      logCaughtError(EXT_ID, err, channel)
      window.UI?.toast?.(this.t.t('toast.failed', { error: message(err) }), { type: 'error' })
    } finally {
      this.store.setState({ busy: null })
    }
    await this.reload(false)
    return ok
  }

  /** Enter / Space on the selected row. */
  async primaryAction(): Promise<void> {
    const row = this.selectedRow
    if (!row) return
    switch (row.kind) {
      case 'toggle':
        await this.runFor(row, 'toggle', { id: row.toggle.id, on: !row.toggle.on })
        return
      case 'power':
        if (!row.profile.active) await this.runFor(row, 'power:set', { profile: row.profile.name })
        return
      case 'audio':
        if (!row.device.isDefault) await this.runFor(row, 'audio:default', { id: row.device.id })
        return
      case 'bluetooth':
        await this.runFor(row, row.device.connected ? 'bt:disconnect' : 'bt:connect', {
          mac: row.device.mac,
        })
        return
      case 'wifi':
        await this.connectWifi(row)
        return
    }
  }

  private async connectWifi(row: Extract<Row, { kind: 'wifi' }>): Promise<void> {
    const { network } = row
    if (network.inUse || this.state.busy) return
    const kind = securityKind(network.security)
    if (!network.known && kind === 'enterprise') {
      window.UI?.toast?.(this.t.t('detail.enterprise'), { type: 'warning' })
      await this.openSettings('wifi')
      return
    }
    this.store.setState({ busy: row.key })
    try {
      const res = await invoke<{ needsPassword: boolean }>('wifi:connect', { ssid: network.ssid })
      if (res?.needsPassword) {
        this.store.setState({
          form: { ssid: network.ssid, security: network.security, connecting: false, error: null },
        })
      } else {
        window.UI?.toast?.(this.t.t('toast.connected', { name: network.ssid }), { type: 'success' })
      }
    } catch (err) {
      logCaughtError(EXT_ID, err, 'wifi:connect')
      window.UI?.toast?.(this.t.t('toast.failed', { error: message(err) }), { type: 'error' })
    } finally {
      this.store.setState({ busy: null })
    }
    window.core?.shell?.refreshShellActions()
    if (!this.state.form) await this.reload(false)
  }

  /**
   * Submits the password form. The password is passed straight to the backend
   * (which writes it to a 0600 temp file) and never stored in state.
   */
  async submitPassword(password: string): Promise<boolean> {
    const form = this.state.form
    if (!form || form.connecting) return false
    if (!isValidPassword(password)) {
      this.store.setState({ form: { ...form, error: this.t.t('form.invalid') } })
      return false
    }
    this.store.setState({ form: { ...form, connecting: true, error: null } })
    try {
      await invoke('wifi:connectNew', { ssid: form.ssid, security: form.security, password })
    } catch (err) {
      logCaughtError(EXT_ID, err, 'wifi:connectNew')
      if (this.state.form?.ssid === form.ssid) {
        this.store.setState({ form: { ...form, connecting: false, error: message(err) } })
      }
      return false
    }
    this.store.setState({ form: null })
    window.UI?.toast?.(this.t.t('toast.connected', { name: form.ssid }), { type: 'success' })
    window.core?.shell?.refreshShellActions()
    await this.reload(false)
    return true
  }

  cancelForm(): void {
    if (!this.state.form) return
    this.store.setState({ form: null })
    window.core?.shell?.refreshShellActions()
  }

  /** ←/→: adjust the selected audio device; the backend call is debounced. */
  nudgeVolume(delta: number): void {
    const row = this.selectedRow
    const snapshot = this.state.snapshot
    if (row?.kind !== 'audio' || !snapshot?.audio) return
    const percent = clampPercent(volumePercent(row.device) + delta)
    this.pendingVolume = { id: row.device.id, percent }
    this.store.setState({ snapshot: this.withPendingVolume(snapshot) })
    if (this.volumeTimer) clearTimeout(this.volumeTimer)
    this.volumeTimer = setTimeout(() => this.flushVolume(), VOLUME_DEBOUNCE_MS)
  }

  /** Sets an absolute volume (slider drag). */
  setVolume(id: number, percent: number): void {
    const snapshot = this.state.snapshot
    if (!snapshot?.audio) return
    this.pendingVolume = { id, percent: clampPercent(percent) }
    this.store.setState({ snapshot: this.withPendingVolume(snapshot) })
    if (this.volumeTimer) clearTimeout(this.volumeTimer)
    this.volumeTimer = setTimeout(() => this.flushVolume(), VOLUME_DEBOUNCE_MS)
  }

  private flushVolume(): void {
    if (this.volumeTimer) clearTimeout(this.volumeTimer)
    this.volumeTimer = null
    const pending = this.pendingVolume
    if (!pending) return
    invoke('audio:volume', pending)
      .catch((err) => {
        logCaughtError(EXT_ID, err, 'audio:volume')
        window.UI?.toast?.(this.t.t('toast.failed', { error: message(err) }), { type: 'error' })
      })
      .finally(() => {
        if (this.pendingVolume === pending) this.pendingVolume = null
      })
  }

  async toggleMute(): Promise<void> {
    const row = this.selectedRow
    if (row?.kind !== 'audio') return
    await this.runFor(row, 'audio:mute', { id: row.device.id })
  }

  /** Destructive targets for hold-Delete: a saved network or a paired device. */
  get deleteTarget(): Row | null {
    const row = this.selectedRow
    if (row?.kind === 'wifi' && row.network.known) return row
    if (row?.kind === 'bluetooth') return row
    return null
  }

  async deleteSelected(): Promise<void> {
    const row = this.deleteTarget
    if (!row) return
    if (row.kind === 'wifi') {
      await this.runFor(
        row,
        'wifi:forget',
        { ssid: row.network.ssid },
        this.t.t('toast.forgot', { name: row.network.ssid })
      )
    } else if (row.kind === 'bluetooth') {
      await this.runFor(
        row,
        'bt:remove',
        { mac: row.device.mac },
        this.t.t('toast.removed', { name: row.device.name })
      )
    }
  }

  async openSettings(page: SettingsPage): Promise<void> {
    try {
      await invoke('openSettings', { page })
    } catch (err) {
      logCaughtError(EXT_ID, err, 'openSettings')
      window.UI?.toast?.(this.t.t('toast.failed', { error: message(err) }), { type: 'error' })
    }
  }

  private installMissing(): void {
    window.core?.shell?.openTool?.('com.nuxy.packages', this.missingPackages.join(', '))
  }

  // ── Keys & Ctrl+K ───────────────────────────────────────────────────────────

  private setOmniBar(value: string): void {
    window.core?.shell?.controlOmniBar?.({ type: 'set', value })
  }

  private primaryLabel(row: Row | null): string {
    const t = this.t.t
    if (!row) return t('actions.select')
    switch (row.kind) {
      case 'toggle':
        return t(row.toggle.on ? 'actions.turnOff' : 'actions.turnOn')
      case 'power':
        return t('actions.select')
      case 'audio':
        return t('actions.setDefault')
      case 'bluetooth':
        return t(row.device.connected ? 'actions.disconnect' : 'actions.connect')
      case 'wifi':
        return t(row.network.inUse ? 'actions.connected' : 'actions.connect')
    }
  }

  private sectionMenu(): ShellAction[] {
    const t = this.t.t
    const query = this.state.query
    return [
      {
        id: 'qs-sections',
        label: t('actions.sections'),
        section: 'filters',
        showInMenu: true,
        children: [
          ...SECTION_TOKENS.map((section): ShellAction => {
            const token = sectionToken(section)
            const on = hasToken(query, token, QS_TOKEN_SPEC)
            return {
              id: `qs-section-${section}`,
              label: `${t(`sections.${section}`)} · ${token}`,
              checked: on,
              showInMenu: true,
              handler: () => this.setOmniBar(applyToken(query, token, QS_TOKEN_SPEC)),
            }
          }),
          {
            id: 'qs-section-all',
            label: t('actions.allSections'),
            showInMenu: true,
            handler: () => this.setOmniBar(removeToken(query, 'all', QS_TOKEN_SPEC)),
          },
        ],
      },
      {
        id: 'qs-open-settings',
        label: t('actions.openSettings'),
        section: 'actions',
        showInMenu: true,
        children: (['wifi', 'bluetooth', 'sound', 'power'] as SettingsPage[]).map((page) => ({
          id: `qs-open-settings-${page}`,
          label: t(`settingsPages.${page}`),
          showInMenu: true,
          handler: () => void this.openSettings(page),
        })),
      },
    ]
  }

  /**
   * List keys (Space, Delete, Ctrl+A…) act on the selected row while the list has
   * focus, or while the omnibar is empty: there is no typed text to edit then.
   */
  private get listKeysActive(): boolean {
    return this.state.listFocused || this.state.query.trim() === ''
  }

  getKeyActions(): ShellAction[] {
    const t = this.t.t
    const row = this.selectedRow
    const { form } = this.state
    const listFocused = this.listKeysActive
    const isAudio = row?.kind === 'audio'
    const deleteTarget = this.deleteTarget
    const idle = (): boolean => this.state.busy === null && this.state.form === null

    const actions: ShellAction[] = [
      pairedKeyAction({
        id: 'qs-navigate',
        label: t('actions.navigate'),
        allowRepeat: true,
        activeOn: () => this.rows.length > 0 && !this.state.form,
        negative: () => this.setSelectedIndex((p) => p - 1),
        positive: () => this.setSelectedIndex((p) => p + 1),
      }),
      {
        id: 'qs-primary',
        key: 'Enter',
        label: this.primaryLabel(row),
        hint: '↵',
        activeOn: () => this.selectedRow !== null && idle(),
        handler: () => this.primaryAction(),
      },
      {
        id: 'qs-primary-space',
        key: ' ',
        label: '',
        activeOn: () => this.listKeysActive && this.selectedRow !== null && idle(),
        handler: () => this.primaryAction(),
      },
      pairedKeyAction({
        id: 'qs-volume',
        label: t('actions.volume'),
        axis: 'horizontal',
        allowRepeat: true,
        activeOn: () => listFocused && isAudio && !form,
        negative: () => this.nudgeVolume(-5),
        positive: () => this.nudgeVolume(5),
      }),
      pairedKeyAction({
        id: 'qs-volume-fine',
        label: t('actions.volumeFine'),
        axis: 'horizontal',
        modifiers: ['shift'],
        allowRepeat: true,
        activeOn: () => listFocused && isAudio && !form,
        negative: () => this.nudgeVolume(-1),
        positive: () => this.nudgeVolume(1),
      }),
      {
        id: 'qs-mute',
        key: 'm',
        modifiers: ['ctrl'],
        label: row?.kind === 'audio' && row.device.muted ? t('actions.unmute') : t('actions.mute'),
        hint: ['⌃', 'M'],
        activeOn: () => isAudio && idle(),
        handler: () => this.toggleMute(),
      },
      {
        id: 'qs-delete',
        key: 'Delete',
        label:
          deleteTarget?.kind === 'bluetooth' ? t('actions.removePairing') : t('actions.forget'),
        hint: 'Del',
        trigger: 'hold',
        holdCancelToast: t('actions.holdCancelled'),
        section: 'actions',
        showInMenu: deleteTarget !== null,
        activeOn: () => listFocused && this.deleteTarget !== null && idle(),
        // Ctrl+K acts on the visibly selected row; only the key needs list focus.
        menuActiveOn: () => this.deleteTarget !== null && idle(),
        // Act on keyup so the still-held key cannot repeat into whatever comes next.
        handler: () => {
          void waitForKeyRelease('Delete', KEY_RELEASE_TIMEOUT_MS).then(() => this.deleteSelected())
        },
      },
      {
        id: 'qs-cancel-form',
        key: 'Escape',
        label: t('actions.cancel'),
        hint: 'Esc',
        activeOn: () => this.state.form !== null,
        handler: () => this.cancelForm(),
      },
      {
        id: 'qs-refresh',
        key: 'r',
        modifiers: ['ctrl'],
        label: t('actions.refresh'),
        section: 'actions',
        showInMenu: true,
        handler: () => void this.reload(true),
      },
      ...this.sectionMenu(),
    ]
    if (row) {
      const page = SETTINGS_PAGE[row.section]
      actions.push({
        id: 'qs-open-settings-current',
        label: `${t('actions.openSettings')} · ${t(`settingsPages.${page}`)}`,
        section: 'actions',
        showInMenu: true,
        handler: () => void this.openSettings(page),
      })
    }
    if (this.missingPackages.length) {
      actions.push({
        id: 'qs-install-missing',
        label: `${t('actions.installMissing')} · ${this.missingPackages.join(' ')}`,
        section: 'actions',
        showInMenu: true,
        handler: () => this.installMissing(),
      })
    }
    return actions
  }
}
