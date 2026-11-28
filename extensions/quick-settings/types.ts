/** Quick on/off settings shown in the "Quick" section, in display order. */
export const TOGGLE_IDS = [
  'wifi',
  'bluetooth',
  'airplane',
  'nightLight',
  'dnd',
  'darkStyle',
  'idleLock',
] as const

export type ToggleId = (typeof TOGGLE_IDS)[number]

/** Toggles backed by a GNOME gsettings key. */
export type GsettingsToggleId = Extract<ToggleId, 'nightLight' | 'dnd' | 'darkStyle' | 'idleLock'>

/** List sections, in display order. */
export const SECTION_IDS = [
  'toggles',
  'power',
  'output',
  'input',
  'wifi',
  'vpn',
  'bluetooth',
] as const

export type SectionId = (typeof SECTION_IDS)[number]

/** Query tokens (`@wifi`) and the sections they jump to. */
export const SECTION_TOKENS = ['toggles', 'power', 'audio', 'wifi', 'vpn', 'bluetooth'] as const

export type SectionToken = (typeof SECTION_TOKENS)[number]

/** CLIs the extension drives; a missing one hides its sections. */
export type Dependency = 'nmcli' | 'bluetoothctl' | 'wpctl' | 'powerprofilesctl' | 'gsettings'

export interface ToggleState {
  id: ToggleId
  on: boolean
}

export interface PowerProfile {
  /** `power-saver` | `balanced` | `performance` (other names are passed through). */
  name: string
  active: boolean
  /** Degradation reason reported by power-profiles-daemon, if any. */
  degraded: string | null
}

export interface AudioDevice {
  /** PipeWire object id (`wpctl` id). */
  id: number
  name: string
  /** Linear volume, 1 = 100% (can exceed 1 when over-amplified). */
  volume: number
  muted: boolean
  isDefault: boolean
}

export interface AudioState {
  sinks: AudioDevice[]
  sources: AudioDevice[]
}

export interface WifiNetwork {
  ssid: string
  /** 0–100. */
  signal: number
  /** nmcli SECURITY column, e.g. `WPA2`, `WPA1 WPA2`, `WPA3`, `WPA2 802.1X`; '' = open. */
  security: string
  channel: number | null
  /** MHz. */
  frequency: number | null
  inUse: boolean
  /** A saved NetworkManager profile with this name exists. */
  known: boolean
}

export interface WifiState {
  /** First Wi-Fi interface (e.g. `wlan0`), null when there is no Wi-Fi hardware. */
  device: string | null
  enabled: boolean
  networks: WifiNetwork[]
  /** Saved Wi-Fi profile names. */
  known: string[]
}

export interface WifiDetails {
  connection: string | null
  addresses: string[]
  gateway: string | null
  dns: string[]
}

export interface BluetoothDevice {
  mac: string
  name: string
  connected: boolean
  paired: boolean
  trusted: boolean
  /** Percent, when the device reports it. */
  battery: number | null
  /** freedesktop icon name from BlueZ (`audio-headphones`, `input-gaming`…). */
  icon: string | null
}

export interface BluetoothState {
  powered: boolean
  devices: BluetoothDevice[]
}

/** A NetworkManager VPN or WireGuard profile. */
export interface VpnConnection {
  name: string
  /** NetworkManager uuid; `wg-quick@<name>` for wg-quick tunnels. */
  uuid: string
  type: 'vpn' | 'wireguard'
  active: boolean
  /**
   * `wg-quick` tunnels are shown read-only: NetworkManager only mirrors them, and
   * switching them needs root (Ctrl+K → systemctl, which asks for the password).
   */
  managedBy: 'networkmanager' | 'wg-quick'
}

/** The last Ctrl+K start / stop of a wg-quick tunnel (systemctl waits for the password). */
export interface TunnelOp {
  id: number
  name: string
  on: boolean
  state: 'pending' | 'failed'
  error?: string
}

/** Everything the tool shows; a null part means its CLI is missing. */
export interface QuickSettingsSnapshot {
  toggles: ToggleState[]
  power: PowerProfile[] | null
  audio: AudioState | null
  wifi: WifiState | null
  bluetooth: BluetoothState | null
  /** VPN / WireGuard profiles; null (or absent) when nmcli is missing. */
  vpn?: VpnConnection[] | null
  tunnelOp?: TunnelOp | null
  missing: Dependency[]
}

/** Security class used to pick the connect flow for a network. */
export type WifiSecurityKind = 'open' | 'psk' | 'sae' | 'enterprise' | 'wep'

// ── Inline (omnibar) actions ──────────────────────────────────────────────────

export type InlineAction =
  | { kind: 'toggle'; id: ToggleId; on: boolean }
  | { kind: 'power'; profile: string }
  | { kind: 'volume'; target: 'sink' | 'source'; percent: number }
  | { kind: 'mute'; target: 'sink' | 'source' }
  | { kind: 'wifi-connect'; name: string }

export interface OpenSectionPayload {
  section: SectionToken
}

export interface EvalItem {
  id: string
  title: string
  subtitle: string
  icon: string
  execute:
    | { channel: 'qs:apply'; payload: InlineAction }
    | { channel: 'qs:open'; payload: OpenSectionPayload }
  confidence: number
}

export interface OpenToolResult {
  toolId: string
  query: string
}

// ── Private channel payloads ──────────────────────────────────────────────────

export interface TogglePayload {
  id: ToggleId
  on: boolean
}

export interface AudioTargetPayload {
  id: number
}

export interface VolumePayload {
  id: number
  /** 0–150. */
  percent: number
}

export interface WifiConnectPayload {
  ssid: string
}

export interface WifiConnectNewPayload {
  ssid: string
  security: string
  password: string
}

export interface VpnPayload {
  uuid: string
}

export interface TunnelPayload {
  name: string
  on: boolean
}

export interface MacPayload {
  mac: string
}

/** `gnome-control-center` panel ids Quick Settings opens. */
export const SETTINGS_PAGES = [
  'wifi',
  'bluetooth',
  'sound',
  'power',
  'network',
  'display',
  'notifications',
  'background',
  'privacy',
] as const

export type SettingsPage = (typeof SETTINGS_PAGES)[number]

export interface StatePayload {
  /** Ask NetworkManager for a fresh scan before listing Wi-Fi networks. */
  rescan?: boolean
}

export interface AirplaneMemory {
  wifi: boolean
  wwan: boolean
  bluetooth: boolean
}
