import type { ShellAction } from '@nuxyorg/core'
import { applyToken, hasToken, logCaughtError, removeToken, waitForKeyRelease } from '@nuxyorg/core'
import { BaseExtensionController, setToolSearchPlaceholder } from '@nuxyorg/extension-sdk'
import { dualAxisKeyAction, pairedKeyAction } from '../ui-default/src/hooks/paired-key-action.ts'
import {
  OMNIBAR_INDEX,
  clampListFocus,
  moveListFocus,
  syncOmniBarFocus,
} from '../ui-default/src/hooks/list-focus.ts'
import {
  SECTION_TOKENS,
  type AudioDevice,
  type Dependency,
  type QuickSettingsSnapshot,
  type SectionId,
  type SettingsPage,
  type ToggleId,
  type VpnConnection,
  type WifiDetails,
} from './types.ts'
import { buildRows, parseQsQuery, QS_TOKEN_SPEC, sectionToken, type Row } from './utils/rows.ts'
import {
  buildDashboard,
  clampFocus,
  initialMenuIndex,
  menuForQuery,
  menuRows,
  moveFocus,
  type Dashboard,
  type Focus,
  MENU_LABELS,
  type MenuId,
  type Tile,
  type VolumeSlider,
} from './utils/dashboard.ts'
import { clampPercent, volumePercent } from './utils/wpctl.ts'
import { isValidPassword, securityKind } from './utils/nmcli.ts'
import { EXT_ID, invoke } from './utils/ipc.ts'

/** Live refresh interval while the tool is open. */
export const TICK_MS = 3000
/** Volume keys are coalesced into one `wpctl` call after this pause. */
export const VOLUME_DEBOUNCE_MS = 150
/** Wi-Fi details load after the selection rests this long. */
export const DETAIL_DEBOUNCE_MS = 150
/** After a radio comes on, the list is re-read this often until something shows up… */
export const SCAN_POLL_MS = 700
/** …at most this many times (~10 s). */
export const SCAN_POLL_MAX = 14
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
  vpn: 'network',
  bluetooth: 'bluetooth',
}

/** GNOME Settings panel of each quick toggle. */
const TOGGLE_PAGE: Record<ToggleId, SettingsPage> = {
  wifi: 'wifi',
  bluetooth: 'bluetooth',
  airplane: 'wifi',
  nightLight: 'display',
  dnd: 'notifications',
  darkStyle: 'background',
  idleLock: 'privacy',
}

/** GNOME Settings panel of a dashboard menu. */
const MENU_PAGE: Record<MenuId, SettingsPage> = {
  wifi: 'wifi',
  bluetooth: 'bluetooth',
  vpn: 'network',
  power: 'power',
  output: 'sound',
  input: 'sound',
}

export interface PasswordForm {
  ssid: string
  security: string
  connecting: boolean
  error: string | null
}

/** An expanded tile / slider panel and its selected row. */
export interface OpenMenu {
  id: MenuId
  index: number
}

export interface QuickSettingsState {
  query: string
  snapshot: QuickSettingsSnapshot | null
  loading: boolean
  error: string | null
  /** List mode: `-1` = the omnibar has focus and no row is selected (list focus rule). */
  selectedIndex: number
  /**
   * Dashboard: ArrowDown moved keyboard focus from the omnibar to the tiles (and
   * their menu). False: the omnibar has focus and no tile / menu row is highlighted.
   */
  dashFocused: boolean
  /** Row key while its command runs. */
  busy: string | null
  /** Details of the connected Wi-Fi network (keyed by SSID). */
  wifiDetails: { ssid: string; details: WifiDetails | null } | null
  form: PasswordForm | null
  /** Dashboard keyboard focus (tile or slider). */
  focus: Focus
  menu: OpenMenu | null
  /** A radio was just turned on from its menu; its list is being filled in. */
  scanning: 'wifi' | 'bluetooth' | null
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
  private dashCache: { snapshot: QuickSettingsSnapshot | null; dashboard: Dashboard } | null = null
  private menuCache: {
    snapshot: QuickSettingsSnapshot | null
    id: MenuId
    rows: Row[]
  } | null = null

  constructor(onUpdate: () => void) {
    super(
      EXT_ID,
      {
        query: '',
        snapshot: null,
        loading: false,
        error: null,
        selectedIndex: OMNIBAR_INDEX,
        dashFocused: false,
        busy: null,
        wifiDetails: null,
        form: null,
        focus: { zone: 'tiles', index: 0, col: 0 },
        menu: null,
        scanning: null,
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

  /** Free text in the omnibar shows the filtered list; otherwise the dashboard. */
  get mode(): 'dashboard' | 'list' {
    return parseQsQuery(this.state.query).text.trim() ? 'list' : 'dashboard'
  }

  get dashboard(): Dashboard {
    const { snapshot } = this.state
    if (this.dashCache?.snapshot === snapshot) return this.dashCache.dashboard
    const dashboard = snapshot ? buildDashboard(snapshot) : { tiles: [], sliders: [], cols: 1 }
    this.dashCache = { snapshot, dashboard }
    return dashboard
  }

  /** Rows of the open menu (empty when none is open). */
  get menuItems(): Row[] {
    const { snapshot, menu } = this.state
    if (!menu || !snapshot) return []
    if (this.menuCache?.snapshot === snapshot && this.menuCache.id === menu.id) {
      return this.menuCache.rows
    }
    const rows = menuRows(snapshot, menu.id, (k) => this.t.t(k))
    this.menuCache = { snapshot, id: menu.id, rows }
    return rows
  }

  get focusedTile(): Tile | null {
    const { focus } = this.state
    return focus.zone === 'tiles' ? (this.dashboard.tiles[focus.index] ?? null) : null
  }

  get focusedSlider(): VolumeSlider | null {
    const { focus } = this.state
    return focus.zone === 'sliders' ? (this.dashboard.sliders[focus.index] ?? null) : null
  }

  /** The row Enter / Delete act on: the list selection or the open menu's row. */
  get selectedRow(): Row | null {
    if (this.mode === 'list') return this.rows[this.state.selectedIndex] ?? null
    const menu = this.state.menu
    return menu ? (this.menuItems[menu.index] ?? null) : null
  }

  /** On the dashboard with no menu open, keys go to the focused tile / slider. */
  private get onDashboard(): boolean {
    return this.mode === 'dashboard' && this.state.menu === null
  }

  /** Keyboard focus is in the view (not the omnibar): row keys may act. */
  get hasFocus(): boolean {
    return this.mode === 'list' ? this.state.selectedIndex >= 0 : this.state.dashFocused
  }

  /** Move focus between the omnibar and the dashboard (tiles and their menu). */
  private setDashFocused(focused: boolean): void {
    if (focused === this.state.dashFocused) return
    window.core?.shell?.controlOmniBar?.(focused ? 'hide' : 'show')
    this.store.setState({ dashFocused: focused })
  }

  /** The device ←/→ and mute act on: a focused slider or a selected audio row. */
  private get volumeTarget(): { key: string; device: AudioDevice } | null {
    if (this.onDashboard) {
      const slider = this.focusedSlider
      return slider ? { key: slider.key, device: slider.device } : null
    }
    const row = this.selectedRow
    return row?.kind === 'audio' ? { key: row.key, device: row.device } : null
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
      this.reportTunnelFailure(snapshot)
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
    const pending = this.pendingQueryMenu
    if (pending && this.state.snapshot) {
      this.pendingQueryMenu = null
      if (this.mode === 'dashboard' && this.menuAvailable(pending)) {
        this.openMenu(pending, { fromQuery: true })
      }
    }
    const { selectedIndex } = this.state
    const nextIndex = clampListFocus(selectedIndex, this.rows.length)
    if (nextIndex !== selectedIndex) this.store.setState({ selectedIndex: nextIndex })
    const focus = clampFocus(this.dashboard, this.state.focus)
    if (JSON.stringify(focus) !== JSON.stringify(this.state.focus)) this.store.setState({ focus })
    const menu = this.state.menu
    if (menu) {
      if (!this.menuAvailable(menu.id)) {
        this.store.setState({ menu: null, form: null })
      } else {
        const last = Math.max(0, this.menuItems.length - 1)
        if (menu.index > last) this.store.setState({ menu: { ...menu, index: last } })
      }
    }
    window.core?.shell?.refreshShellActions()
    this.scheduleDetails()
  }

  setQuery(query: string): void {
    if (query === this.state.query) return
    // Typing returns focus to the omnibar: nothing stays selected.
    if (this.hasFocus) window.core?.shell?.controlOmniBar?.('show')
    this.store.setState({ query, selectedIndex: OMNIBAR_INDEX, dashFocused: false })
    if (this.mode === 'list') {
      if (this.state.menu) this.store.setState({ menu: null, form: null })
    } else {
      const menu = menuForQuery(parseQsQuery(query))
      // Opened from the omnibar ("Wi-Fi networks") before the first snapshot:
      // open the menu once the snapshot is in.
      this.pendingQueryMenu = menu && !this.state.snapshot ? menu : null
      if (menu && this.menuAvailable(menu)) this.openMenu(menu, { fromQuery: true })
      else if (this.state.menu) this.store.setState({ menu: null, form: null })
    }
    this.afterRowsChanged()
  }

  // ── Dashboard ───────────────────────────────────────────────────────────────

  /** Where a menu belongs: the tile or slider it expands from. */
  private menuOrigin(id: MenuId): Focus | null {
    const { tiles, sliders } = this.dashboard
    const t = tiles.findIndex((x) => x.menu === id)
    if (t >= 0) return { zone: 'tiles', index: t, col: t % this.dashboard.cols }
    const s = sliders.findIndex((x) => x.menu === id)
    if (s >= 0) return { zone: 'sliders', index: s, col: this.state.focus.col }
    return null
  }

  private menuAvailable(id: MenuId): boolean {
    if (id === 'output' || id === 'input') {
      const devices =
        id === 'output' ? this.state.snapshot?.audio?.sinks : this.state.snapshot?.audio?.sources
      return (devices?.length ?? 0) > 0
    }
    return this.menuOrigin(id) !== null
  }

  /** True while the open menu came from a `@token` in the omnibar. */
  private menuFromQuery = false
  /** A `@token` menu requested before any snapshot existed. */
  private pendingQueryMenu: MenuId | null = null

  openMenu(id: MenuId, opts: { fromQuery?: boolean } = {}): void {
    const snapshot = this.state.snapshot
    if (!snapshot) return
    this.menuFromQuery = opts.fromQuery ?? false
    const origin = this.menuOrigin(id)
    // A `@token` menu keeps the omnibar focus: no row is selected until ↓. Enter on a
    // tile or Ctrl+O moves focus into the menu, onto the current row.
    const focusMenu = !this.menuFromQuery
    if (focusMenu) this.setDashFocused(true)
    const index = focusMenu
      ? initialMenuIndex(menuRows(snapshot, id, (k) => this.t.t(k)))
      : OMNIBAR_INDEX
    this.store.setState({
      menu: { id, index },
      form: null,
      ...(origin ? { focus: origin } : {}),
    })
    window.core?.shell?.refreshShellActions()
    this.scheduleDetails()
  }

  closeMenu(): void {
    if (!this.state.menu) return
    this.store.setState({ menu: null, form: null })
    if (this.menuFromQuery && parseQsQuery(this.state.query).sections.size) this.setOmniBar('')
    this.menuFromQuery = false
    window.core?.shell?.refreshShellActions()
  }

  setMenuIndex(index: number | ((prev: number) => number)): void {
    const menu = this.state.menu
    if (!menu) return
    const raw = typeof index === 'function' ? index(menu.index) : index
    const next = Math.min(Math.max(raw, OMNIBAR_INDEX), this.menuItems.length - 1)
    this.setDashFocused(next >= 0)
    this.store.setState({
      menu: { ...menu, index: next },
      form: next === menu.index ? this.state.form : null,
    })
    window.core?.shell?.refreshShellActions()
    this.scheduleDetails()
  }

  setFocus(focus: Focus): void {
    this.setDashFocused(true)
    this.store.setState({ focus: clampFocus(this.dashboard, focus) })
    window.core?.shell?.refreshShellActions()
  }

  private move(dir: 'up' | 'down' | 'left' | 'right'): void {
    const { focus } = this.state
    const next = moveFocus(this.dashboard, focus, dir)
    // ↑ with nowhere to go (the top row) hands focus back to the omnibar.
    if (dir === 'up' && JSON.stringify(next) === JSON.stringify(focus)) {
      this.setDashFocused(false)
      window.core?.shell?.refreshShellActions()
      return
    }
    this.setFocus(next)
  }

  /** ↑/↓ in whatever is showing: list, open menu or dashboard. */
  private navigate(delta: 1 | -1): void {
    if (this.mode === 'list') {
      const prev = this.state.selectedIndex
      this.applySelectedIndex(prev, moveListFocus(prev, delta, this.rows.length))
    } else if (this.state.menu) {
      const { index } = this.state.menu
      this.setMenuIndex(moveListFocus(index, delta, this.menuItems.length))
    } else if (this.state.dashFocused) {
      this.move(delta > 0 ? 'down' : 'up')
    } else if (delta > 0) {
      // ↓ from the omnibar: the first tile (or slider).
      this.setFocus({ zone: 'tiles', index: 0, col: 0 })
    }
  }

  /** Enter on the dashboard: expand a tile / slider menu, or toggle a plain tile. */
  async activateFocused(): Promise<void> {
    const tile = this.focusedTile
    if (tile) {
      if (tile.menu) this.openMenu(tile.menu)
      else await this.toggleTile(tile)
      return
    }
    const slider = this.focusedSlider
    if (slider) this.openMenu(slider.menu)
  }

  /** Space on the dashboard: switch a tile on/off, mute a slider. */
  async toggleFocused(): Promise<void> {
    const tile = this.focusedTile
    if (tile?.kind === 'power') this.openMenu('power')
    else if (tile) await this.toggleTile(tile)
    else if (this.focusedSlider) await this.toggleMute()
  }

  private async toggleTile(tile: Tile): Promise<void> {
    if (tile.kind === 'vpn') {
      await this.toggleVpn(tile)
      return
    }
    if (tile.kind !== 'toggle' || this.state.busy) return
    const on = !tile.toggle.on
    this.patchToggle(tile.toggle.id, on)
    await this.runFor(tile.key, 'toggle', { id: tile.toggle.id, on })
  }

  /** VPN tile Space: disconnect every active profile, or connect the first one. */
  /** NetworkManager VPN profiles the tile can switch (wg-quick tunnels are read-only). */
  private switchableVpn(tile: Extract<Tile, { kind: 'vpn' }>): VpnConnection[] {
    return tile.connections.filter((v) => v.managedBy === 'networkmanager')
  }

  private async toggleVpn(tile: Extract<Tile, { kind: 'vpn' }>): Promise<void> {
    if (this.state.busy) return
    const switchable = this.switchableVpn(tile)
    const active = switchable.filter((v) => v.active)
    if (active.length === 0) {
      const first = switchable[0]
      if (first) await this.runFor(tile.key, 'vpn:up', { uuid: first.uuid })
      return
    }
    for (const [i, vpn] of active.entries()) {
      const last = i === active.length - 1
      if (!(await this.runFor(tile.key, 'vpn:down', { uuid: vpn.uuid }, undefined, last))) return
    }
  }

  /** The selected row is a wg-quick tunnel: shown, but switched only from Ctrl+K. */
  private get rowReadOnly(): boolean {
    const row = this.selectedRow
    return row?.kind === 'vpn' && row.vpn.managedBy === 'wg-quick'
  }

  /** Space has something to do on the focused tile / slider. */
  private get spaceAvailable(): boolean {
    const tile = this.focusedTile
    if (tile?.kind === 'vpn') return this.switchableVpn(tile).length > 0
    return tile !== null || this.focusedSlider !== null
  }

  /** wg-quick tunnels (Ctrl+K start / stop). */
  get tunnels(): VpnConnection[] {
    return (this.state.snapshot?.vpn ?? []).filter((v) => v.managedBy === 'wg-quick')
  }

  /** A Ctrl+K tunnel request is waiting for the password. */
  get tunnelPending(): string | null {
    const op = this.state.snapshot?.tunnelOp
    return op?.state === 'pending' ? op.name : null
  }

  /**
   * Ctrl+K start / stop of a wg-quick tunnel: systemd asks for the password, so
   * the backend returns at once and the result comes with the next refreshes.
   */
  async setTunnel(name: string, on: boolean): Promise<void> {
    try {
      await invoke('tunnel:set', { name, on })
      window.UI?.toast?.(this.t.t('toast.tunnelAuth', { name }), { type: 'info' })
    } catch (err) {
      logCaughtError(EXT_ID, err, 'tunnel:set')
      window.UI?.toast?.(this.t.t('toast.failed', { error: message(err) }), { type: 'error' })
    }
    await this.reload(false)
  }

  private lastTunnelFailure = 0

  private reportTunnelFailure(snapshot: QuickSettingsSnapshot): void {
    const op = snapshot.tunnelOp
    if (op?.state !== 'failed' || op.id === this.lastTunnelFailure) return
    this.lastTunnelFailure = op.id
    window.UI?.toast?.(this.t.t('toast.failed', { error: op.error ?? op.name }), { type: 'error' })
  }

  setSelectedIndex(index: number | ((prev: number) => number)): void {
    const prev = this.state.selectedIndex
    const raw = typeof index === 'function' ? index(prev) : index
    const next = Math.min(Math.max(raw, OMNIBAR_INDEX), this.rows.length - 1)
    syncOmniBarFocus(prev, next)
    this.applySelectedIndex(prev, next)
  }

  /** Select `next` in list mode (the omnibar handoff already happened). */
  private applySelectedIndex(prev: number, next: number): void {
    this.store.setState({
      selectedIndex: next,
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
    key: string,
    channel: string,
    payload: unknown,
    success?: string,
    reload = true
  ): Promise<boolean> {
    if (this.state.busy) return false
    this.store.setState({ busy: key })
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
    if (reload) await this.reload(false)
    return ok
  }

  /** Enter / Space on the selected row. */
  async primaryAction(): Promise<void> {
    // Enter from the omnibar with text typed takes the first result (list focus moves to it).
    if (this.mode === 'list' && !this.selectedRow && this.rows.length) this.setSelectedIndex(0)
    const row = this.selectedRow
    if (!row) return
    switch (row.kind) {
      case 'toggle':
        await this.runFor(row.key, 'toggle', { id: row.toggle.id, on: !row.toggle.on })
        return
      case 'power':
        if (!row.profile.active)
          await this.runFor(row.key, 'power:set', { profile: row.profile.name })
        return
      case 'audio':
        if (!row.device.isDefault)
          await this.runFor(row.key, 'audio:default', { id: row.device.id })
        return
      case 'bluetooth':
        await this.runFor(row.key, row.device.connected ? 'bt:disconnect' : 'bt:connect', {
          mac: row.device.mac,
        })
        return
      case 'wifi':
        await this.connectWifi(row)
        return
      case 'vpn':
        if (row.vpn.managedBy === 'wg-quick') return
        await this.runFor(row.key, row.vpn.active ? 'vpn:down' : 'vpn:up', { uuid: row.vpn.uuid })
        return
    }
  }

  /** Wi-Fi / Bluetooth menu opened while that radio is off: the toggle it needs. */
  get radioOffMenu(): 'wifi' | 'bluetooth' | null {
    const menu = this.state.menu
    if (this.mode !== 'dashboard' || !menu) return null
    if (menu.id !== 'wifi' && menu.id !== 'bluetooth') return null
    const toggle = this.state.snapshot?.toggles.find((x) => x.id === menu.id)
    return toggle && !toggle.on ? menu.id : null
  }

  /**
   * Shows a toggle's new state at once; the reload after the command confirms it
   * (or puts it back when the command failed).
   */
  private patchToggle(id: ToggleId, on: boolean): void {
    const snap = this.state.snapshot
    if (!snap) return
    this.store.setState({
      snapshot: {
        ...snap,
        toggles: snap.toggles.map((x) => (x.id === id ? { ...x, on } : x)),
        wifi:
          id === 'wifi' && snap.wifi
            ? { ...snap.wifi, enabled: on, networks: on ? snap.wifi.networks : [] }
            : snap.wifi,
        bluetooth:
          id === 'bluetooth' && snap.bluetooth
            ? { ...snap.bluetooth, powered: on }
            : snap.bluetooth,
      },
    })
  }

  /**
   * Enter in a menu whose radio is off: on at once, then the list fills in as
   * NetworkManager / BlueZ find things (no blocking `--rescan yes`).
   */
  async turnOnMenuRadio(): Promise<void> {
    const id = this.radioOffMenu
    if (!id || this.state.busy) return
    this.patchToggle(id, true)
    this.store.setState({ scanning: id })
    const ok = await this.runFor(`toggle:${id}`, 'toggle', { id, on: true }, undefined, false)
    try {
      if (!ok) {
        await this.reload(false)
        return
      }
      for (let i = 0; i < SCAN_POLL_MAX; i++) {
        await this.reload(false)
        if (this.state.menu?.id !== id || this.menuItems.length > 0 || !this.tick) return
        await new Promise((resolve) => setTimeout(resolve, SCAN_POLL_MS))
      }
    } finally {
      if (this.state.scanning === id) this.store.setState({ scanning: null })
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
    const target = this.volumeTarget
    const snapshot = this.state.snapshot
    if (!target || !snapshot?.audio) return
    const percent = clampPercent(volumePercent(target.device) + delta)
    this.pendingVolume = { id: target.device.id, percent }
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
    const target = this.volumeTarget
    if (!target) return
    await this.runFor(target.key, 'audio:mute', { id: target.device.id })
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
        row.key,
        'wifi:forget',
        { ssid: row.network.ssid },
        this.t.t('toast.forgot', { name: row.network.ssid })
      )
    } else if (row.kind === 'bluetooth') {
      await this.runFor(
        row.key,
        'bt:remove',
        { mac: row.device.mac },
        this.t.t('toast.removed', { name: row.device.name })
      )
    }
  }

  /** Settings panel for what is focused: tile / slider, open menu, or list row. */
  get settingsPage(): SettingsPage | null {
    if (this.mode === 'dashboard') {
      if (this.state.menu) return MENU_PAGE[this.state.menu.id]
      if (!this.state.dashFocused) return null // no tile is highlighted
      const tile = this.focusedTile
      if (tile?.kind === 'toggle') return TOGGLE_PAGE[tile.toggle.id]
      if (tile) return MENU_PAGE[tile.menu]
      return this.focusedSlider ? 'sound' : null
    }
    // From the omnibar (nothing selected): the first result, like Enter.
    const row = this.selectedRow ?? this.rows[0] ?? null
    if (!row) return null
    return row.kind === 'toggle' ? TOGGLE_PAGE[row.toggle.id] : SETTINGS_PAGE[row.section]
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
      case 'vpn':
        return t(row.vpn.active ? 'actions.disconnect' : 'actions.connect')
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

  /** Row keys (Space, ←→, Delete) act only while focus is in the view, not the omnibar. */
  private get listKeysActive(): boolean {
    return this.hasFocus
  }

  /** Enter's label for the focused tile / slider. */
  private dashboardLabel(): string {
    const t = this.t.t
    const tile = this.focusedTile
    if (tile?.menu) return t('actions.expand')
    if (tile?.kind === 'toggle') return t(tile.toggle.on ? 'actions.turnOff' : 'actions.turnOn')
    if (this.focusedSlider) return t('actions.devices')
    return t('actions.select')
  }

  /** Space's label: on/off for tiles, mute for sliders. */
  private spaceLabel(): string {
    const t = this.t.t
    const tile = this.focusedTile
    if (tile?.kind === 'toggle') return t(tile.toggle.on ? 'actions.turnOff' : 'actions.turnOn')
    if (tile?.kind === 'vpn') {
      const switchable = this.switchableVpn(tile)
      if (!switchable.length) return ''
      return t(switchable.some((v) => v.active) ? 'actions.disconnect' : 'actions.connect')
    }
    const slider = this.focusedSlider
    if (slider) return t(slider.device.muted ? 'actions.unmute' : 'actions.mute')
    return ''
  }

  getKeyActions(): ShellAction[] {
    const t = this.t.t
    const row = this.selectedRow
    const deleteTarget = this.deleteTarget
    const idle = (): boolean => this.state.busy === null && this.state.form === null
    const dash = (): boolean => this.onDashboard
    const onTiles = (): boolean => dash() && this.state.dashFocused && this.focusedTile !== null
    const volumeTarget = this.volumeTarget
    const hasVolume = (): boolean => this.volumeTarget !== null && !this.state.form
    const showsDashboard = this.onDashboard
    const enterLabel = showsDashboard
      ? this.dashboardLabel()
      : !row && this.radioOffMenu
        ? t('actions.turnOn')
        : this.primaryLabel(row)

    const actions: ShellAction[] = [
      pairedKeyAction({
        id: 'qs-navigate',
        label: t('actions.navigate'),
        allowRepeat: true,
        // On tiles the ↑↓←→ group below takes over (one status-bar entry).
        activeOn: () =>
          !this.state.form &&
          !onTiles() &&
          (this.mode === 'list'
            ? this.rows.length > 0
            : this.dashboard.tiles.length + this.dashboard.sliders.length > 0),
        negative: () => this.navigate(-1),
        positive: () => this.navigate(1),
      }),
      dualAxisKeyAction({
        id: 'qs-tiles-nav',
        label: t('actions.navigate'),
        allowRepeat: true,
        activeOn: () => onTiles() && !this.state.form,
        up: () => this.move('up'),
        down: () => this.move('down'),
        left: () => this.move('left'),
        right: () => this.move('right'),
      }),
      {
        id: 'qs-primary',
        key: 'Enter',
        label: enterLabel,
        hint: '↵',
        activeOn: () =>
          idle() &&
          (this.onDashboard
            ? this.state.dashFocused && (this.focusedTile !== null || this.focusedSlider !== null)
            : this.mode === 'list' && !this.selectedRow
              ? this.rows.length > 0 // from the omnibar: the first result
              : (this.selectedRow !== null && !this.rowReadOnly) || this.radioOffMenu !== null),
        handler: () => {
          if (this.onDashboard) return this.activateFocused()
          if (!this.selectedRow && this.radioOffMenu) return this.turnOnMenuRadio()
          return this.primaryAction()
        },
      },
      {
        id: 'qs-primary-space',
        key: ' ',
        label: showsDashboard ? this.spaceLabel() : '',
        hint: showsDashboard && this.spaceLabel() ? 'Space' : undefined,
        activeOn: () =>
          this.listKeysActive &&
          idle() &&
          (this.onDashboard ? this.spaceAvailable : this.selectedRow !== null && !this.rowReadOnly),
        handler: () => (this.onDashboard ? this.toggleFocused() : this.primaryAction()),
      },
      pairedKeyAction({
        id: 'qs-volume',
        label: t('actions.volume'),
        axis: 'horizontal',
        allowRepeat: true,
        activeOn: () => this.listKeysActive && hasVolume(),
        negative: () => this.nudgeVolume(-5),
        positive: () => this.nudgeVolume(5),
      }),
      pairedKeyAction({
        id: 'qs-volume-fine',
        label: t('actions.volumeFine'),
        axis: 'horizontal',
        modifiers: ['shift'],
        allowRepeat: true,
        activeOn: () => this.listKeysActive && hasVolume(),
        negative: () => this.nudgeVolume(-1),
        positive: () => this.nudgeVolume(1),
      }),
      {
        id: 'qs-mute',
        key: 'm',
        modifiers: ['ctrl'],
        label: volumeTarget?.device.muted ? t('actions.unmute') : t('actions.mute'),
        hint: ['⌃', 'M'],
        activeOn: () => this.listKeysActive && this.volumeTarget !== null && idle(),
        handler: () => this.toggleMute(),
      },
      {
        id: 'qs-output-device',
        key: 'o',
        modifiers: ['ctrl'],
        label: t('actions.outputDevice'),
        hint: ['⌃', 'O'],
        section: 'actions',
        showInMenu: this.mode === 'dashboard' && this.menuAvailable('output'),
        activeOn: () =>
          this.mode === 'dashboard' &&
          this.state.menu?.id !== 'output' &&
          this.menuAvailable('output') &&
          idle(),
        menuActiveOn: () => this.mode === 'dashboard' && this.menuAvailable('output') && idle(),
        handler: () => this.openMenu('output'),
      },
      {
        id: 'qs-delete',
        key: 'Delete',
        label:
          deleteTarget?.kind === 'bluetooth' ? t('actions.removePairing') : t('actions.forget'),
        hint: 'Del',
        trigger: 'hold',
        section: 'actions',
        showInMenu: deleteTarget !== null,
        activeOn: () => this.listKeysActive && this.deleteTarget !== null && idle(),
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
        breadcrumb: [this.state.form?.ssid ?? ''],
        hint: 'Esc',
        activeOn: () => this.state.form !== null,
        handler: () => this.cancelForm(),
      },
      {
        id: 'qs-close-menu',
        key: 'Escape',
        label: t('actions.close'),
        breadcrumb: this.state.menu ? [t(MENU_LABELS[this.state.menu.id])] : [],
        hint: 'Esc',
        activeOn: () =>
          this.state.form === null && this.state.menu !== null && this.mode === 'dashboard',
        handler: () => this.closeMenu(),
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
    for (const tunnel of this.tunnels) {
      actions.push({
        id: `qs-tunnel-${tunnel.name}`,
        label: t(tunnel.active ? 'actions.tunnelStop' : 'actions.tunnelStart', {
          name: tunnel.name,
        }),
        section: 'actions',
        showInMenu: true,
        menuActiveOn: () => this.tunnelPending === null,
        handler: () => this.setTunnel(tunnel.name, !tunnel.active),
      })
    }
    const page = this.settingsPage
    if (page) {
      actions.push({
        id: 'qs-open-settings-current',
        key: 'Enter',
        modifiers: ['ctrl'],
        label: `${t('actions.openSettings')} · ${t(`settingsPages.${page}`)}`,
        hint: ['⌃', '↵'],
        section: 'actions',
        showInMenu: true,
        activeOn: () => this.settingsPage !== null && this.state.form === null,
        handler: () => {
          const current = this.settingsPage
          return current ? this.openSettings(current) : undefined
        },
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
