import type { CoreContext } from '@nuxyorg/extension-sdk'
import type { ProviderEvalPayload } from '@nuxyorg/core'
import {
  SECTION_TOKENS,
  TOGGLE_IDS,
  type AirplaneMemory,
  type AudioState,
  type AudioTargetPayload,
  type BluetoothState,
  type Dependency,
  type EvalItem,
  type InlineAction,
  type MacPayload,
  type VpnConnection,
  type VpnPayload,
  type TunnelOp,
  type TunnelPayload,
  type OpenSectionPayload,
  type OpenToolResult,
  type PowerProfile,
  type QuickSettingsSnapshot,
  type SectionToken,
  SETTINGS_PAGES,
  type StatePayload,
  type ToggleId,
  type TogglePayload,
  type ToggleState,
  type VolumePayload,
  type WifiConnectNewPayload,
  type WifiConnectPayload,
  type WifiDetails,
  type WifiState,
} from './types.ts'
import type { Command } from './utils/command.ts'
import {
  GSETTINGS_TOGGLE_IDS,
  gsettingsGetArgs,
  gsettingsIsOn,
  gsettingsSetArgs,
  isGsettingsToggle,
} from './utils/gsettings.ts'
import { isValidProfileName, parsePowerProfiles, powerProfileSet } from './utils/power-profiles.ts'
import {
  parseWpctlStatus,
  volumePercent,
  wpctlSetDefault,
  wpctlSetVolume,
  wpctlToggleMute,
} from './utils/wpctl.ts'
import {
  isValidPassword,
  isValidUuid,
  nmcliAddProfile,
  nmcliConnectKnown,
  nmcliConnectOpen,
  nmcliDeleteUuid,
  nmcliDevShow,
  nmcliForget,
  nmcliRadio,
  nmcliUpWithPasswdFile,
  nmcliWifiList,
  nmcliConnectionList,
  nmcliVpnDown,
  nmcliVpnUp,
  parseVpnList,
  parseConAddUuid,
  parseDevShow,
  parseKnownWifi,
  parseRadio,
  parseWifiDevice,
  parseWifiList,
  passwdFileContent,
  securityKind,
  type RadioState,
} from './utils/nmcli.ts'
import {
  WG_QUICK_LIST,
  isValidTunnelName,
  parseWgQuickUnits,
  systemctlTunnel,
  type WgQuickTunnel,
} from './utils/wg-quick.ts'
import {
  bluetoothctl,
  isValidMac,
  parseBluetoothInfo,
  parseBluetoothShow,
  parsePairedDevices,
} from './utils/bluetooth.ts'
import { matchInline, normalize, type InlineIntent } from './utils/match.ts'
import { TOGGLE_ICONS } from './utils/icons.ts'
import { EXT_ID } from './utils/ipc.ts'

const AIRPLANE_FILE = 'airplane.json'
const DEPENDENCY_ORDER: Dependency[] = [
  'gsettings',
  'powerprofilesctl',
  'wpctl',
  'nmcli',
  'bluetoothctl',
]
const MAX_WIFI_ITEMS = 5

type ExecResult = { stdout: string; stderr?: string; code: number }

function isEnoent(err: unknown): boolean {
  return (err as NodeJS.ErrnoException | null)?.code === 'ENOENT'
}

function isToggleId(id: unknown): id is ToggleId {
  return typeof id === 'string' && (TOGGLE_IDS as readonly string[]).includes(id)
}

function isSectionToken(s: unknown): s is SectionToken {
  return typeof s === 'string' && (SECTION_TOKENS as readonly string[]).includes(s)
}

function nonEmptyString(value: unknown, what: string): string {
  if (typeof value !== 'string' || value.trim() === '' || /[\r\n\0]/.test(value)) {
    throw new Error(`Invalid ${what}`)
  }
  return value
}

export function register(core: CoreContext): void {
  let lastSnapshot: QuickSettingsSnapshot | null = null
  core.registry.registerTool({ name: 'quick-settings' })
  core.registry.registerProvider({ name: 'quick-settings' })

  const t = (key: string, vars?: Record<string, string | number>): string => core.i18n.t(key, vars)

  // ── exec helpers ────────────────────────────────────────────────────────────

  /** Runs a command; null when the binary is missing (`missing` collects it). */
  async function probe(
    cmd: string,
    args: string[],
    missing?: Set<Dependency>
  ): Promise<ExecResult | null> {
    try {
      return await core.shell.exec(cmd, args)
    } catch (err) {
      if (isEnoent(err)) {
        missing?.add(cmd as Dependency)
        return null
      }
      throw err
    }
  }

  /** Runs a command and throws its stderr on a non-zero exit. */
  async function run({ cmd, args }: Command): Promise<string> {
    let res: ExecResult
    try {
      res = await core.shell.exec(cmd, args)
    } catch (err) {
      if (isEnoent(err)) throw new Error(t('error.missing', { cmd }))
      throw err
    }
    if (res.code !== 0) {
      throw new Error(
        res.stderr?.trim() || res.stdout.trim() || `${cmd} exited with code ${res.code}`
      )
    }
    return res.stdout
  }

  // ── readers ─────────────────────────────────────────────────────────────────

  async function readGsettings(missing?: Set<Dependency>): Promise<ToggleState[]> {
    const states = await Promise.all(
      GSETTINGS_TOGGLE_IDS.map(async (id): Promise<ToggleState | null> => {
        const res = await probe('gsettings', gsettingsGetArgs(id), missing)
        // A missing schema/key exits non-zero: the toggle is hidden.
        if (!res || res.code !== 0) return null
        return { id, on: gsettingsIsOn(id, res.stdout) }
      })
    )
    return states.filter((s): s is ToggleState => s !== null)
  }

  async function readRadio(missing?: Set<Dependency>): Promise<RadioState | null> {
    const res = await probe('nmcli', ['-t', 'radio'], missing)
    return res && res.code === 0 ? parseRadio(res.stdout) : null
  }

  async function readKnownWifi(): Promise<string[]> {
    const res = await probe('nmcli', ['-t', '-f', 'NAME,TYPE', 'connection', 'show'])
    return res && res.code === 0 ? parseKnownWifi(res.stdout) : []
  }

  async function readWifiDevice(): Promise<string | null> {
    const res = await probe('nmcli', ['-t', '-f', 'DEVICE,TYPE', 'device'])
    return res && res.code === 0 ? parseWifiDevice(res.stdout) : null
  }

  async function readWifi(radio: RadioState | null, rescan: boolean): Promise<WifiState | null> {
    if (!radio) return null
    const [device, known] = await Promise.all([readWifiDevice(), readKnownWifi()])
    if (!device) return { device: null, enabled: false, networks: [], known }
    if (!radio.wifi) return { device, enabled: false, networks: [], known }
    const list = await probe(nmcliWifiList(rescan).cmd, nmcliWifiList(rescan).args)
    const networks = list && list.code === 0 ? parseWifiList(list.stdout, known) : []
    return { device, enabled: true, networks, known }
  }

  /** `wg-quick@` tunnels from systemd (empty when systemctl is missing). */
  async function readTunnels(): Promise<WgQuickTunnel[]> {
    const res = await probe(WG_QUICK_LIST.cmd, WG_QUICK_LIST.args)
    return res && res.code === 0 ? parseWgQuickUnits(res.stdout) : []
  }

  /** NetworkManager profiles plus wg-quick tunnels: active first, then by name. */
  function mergeVpn(nm: VpnConnection[] | null, tunnels: WgQuickTunnel[]): VpnConnection[] | null {
    if (nm === null && tunnels.length === 0) return null
    const wg: VpnConnection[] = tunnels.map((x) => ({
      name: x.name,
      uuid: `wg-quick@${x.name}`,
      type: 'wireguard',
      active: x.active,
      managedBy: 'wg-quick',
    }))
    return [...wg, ...(nm ?? [])].sort(
      (a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name)
    )
  }

  /** Last Ctrl+K tunnel start / stop; failures stay until the next request. */
  let tunnelOp: TunnelOp | null = null
  let tunnelOpId = 0

  /** VPN / WireGuard profiles; null when nmcli is missing (reported by readRadio). */
  async function readVpn(): Promise<VpnConnection[] | null> {
    const { cmd, args } = nmcliConnectionList()
    const res = await probe(cmd, args)
    if (!res) return null
    return res.code === 0 ? parseVpnList(res.stdout) : []
  }

  /** A VPN uuid from a payload, checked against the current profiles. */
  async function vpnUuid(payload: unknown): Promise<string> {
    const uuid = (payload as Partial<VpnPayload> | null)?.uuid
    if (!isValidUuid(uuid)) throw new Error('Invalid connection id')
    const vpn = await readVpn()
    if (!vpn?.some((v) => v.uuid === uuid)) throw new Error('Not a VPN connection')
    return uuid
  }

  async function readBluetoothPower(missing?: Set<Dependency>): Promise<boolean | null> {
    const res = await probe('bluetoothctl', ['show'], missing)
    if (!res) return null
    return parseBluetoothShow(res.stdout)?.powered ?? null
  }

  async function readBluetooth(powered: boolean | null): Promise<BluetoothState | null> {
    if (powered === null) return null
    const paired = await probe('bluetoothctl', ['devices', 'Paired'])
    const list = paired ? parsePairedDevices(paired.stdout) : []
    const devices = await Promise.all(
      list.map(async ({ mac, name }) => {
        const info = await probe('bluetoothctl', ['info', mac])
        const parsed = info ? parseBluetoothInfo(info.stdout) : null
        return (
          parsed ?? {
            mac,
            name,
            connected: false,
            paired: true,
            trusted: false,
            battery: null,
            icon: null,
          }
        )
      })
    )
    devices.sort(
      (a, b) => Number(b.connected) - Number(a.connected) || a.name.localeCompare(b.name)
    )
    return { powered, devices }
  }

  async function readPower(missing?: Set<Dependency>): Promise<PowerProfile[] | null> {
    const res = await probe('powerprofilesctl', ['list'], missing)
    if (!res || res.code !== 0) return null
    const profiles = parsePowerProfiles(res.stdout)
    return profiles.length ? profiles : null
  }

  async function readAudio(missing?: Set<Dependency>): Promise<AudioState | null> {
    const res = await probe('wpctl', ['status'], missing)
    if (!res || res.code !== 0) return null
    return parseWpctlStatus(res.stdout)
  }

  function radioToggles(
    radio: RadioState | null,
    wifi: WifiState | null,
    bt: boolean | null
  ): ToggleState[] {
    const toggles: ToggleState[] = []
    if (radio && wifi?.device) toggles.push({ id: 'wifi', on: radio.wifi })
    if (bt !== null) toggles.push({ id: 'bluetooth', on: bt })
    if (radio) toggles.push({ id: 'airplane', on: !radio.wifi && !radio.wwan && bt !== true })
    return toggles
  }

  async function snapshot(rescan: boolean): Promise<QuickSettingsSnapshot> {
    const missing = new Set<Dependency>()
    const [gsettings, power, audio, radio, btPowered, nmVpn, tunnels] = await Promise.all([
      readGsettings(missing),
      readPower(missing),
      readAudio(missing),
      readRadio(missing),
      readBluetoothPower(missing),
      readVpn(),
      readTunnels(),
    ])
    const [wifi, bluetooth] = await Promise.all([readWifi(radio, rescan), readBluetooth(btPowered)])
    return {
      toggles: [...radioToggles(radio, wifi, btPowered), ...gsettings].sort(
        (a, b) => TOGGLE_IDS.indexOf(a.id) - TOGGLE_IDS.indexOf(b.id)
      ),
      power,
      audio,
      wifi,
      bluetooth,
      vpn: mergeVpn(nmVpn, tunnels),
      tunnelOp,
      missing: DEPENDENCY_ORDER.filter((d) => missing.has(d)),
    }
  }

  // ── writers ─────────────────────────────────────────────────────────────────

  async function setAirplane(on: boolean): Promise<void> {
    if (on) {
      const [radio, bt] = await Promise.all([readRadio(), readBluetoothPower()])
      const memory: AirplaneMemory = {
        wifi: radio?.wifi ?? true,
        wwan: radio?.wwan ?? true,
        bluetooth: bt ?? false,
      }
      await core.storage.write(AIRPLANE_FILE, memory)
      await run(nmcliRadio('all', false))
      if (bt !== null) await run(bluetoothctl('power', 'off'))
      return
    }
    const memory = (await core.storage.read<AirplaneMemory>(AIRPLANE_FILE)) ?? {
      wifi: true,
      wwan: true,
      bluetooth: true,
    }
    await run(nmcliRadio('wifi', memory.wifi))
    await run(nmcliRadio('wwan', memory.wwan))
    if (memory.bluetooth) {
      // No adapter is not an error when leaving airplane mode.
      await run(bluetoothctl('power', 'on')).catch((err) =>
        core.logger.warn('quick-settings: bluetooth power on failed', err)
      )
    }
    await core.storage.write(AIRPLANE_FILE, null)
  }

  async function setToggle(payload: unknown): Promise<void> {
    const { id, on } = (payload ?? {}) as Partial<TogglePayload>
    if (!isToggleId(id) || typeof on !== 'boolean') throw new Error('Invalid toggle')
    core.logger.info(`quick-settings: ${id} → ${on ? 'on' : 'off'}`)
    if (isGsettingsToggle(id)) {
      await run({ cmd: 'gsettings', args: gsettingsSetArgs(id, on) })
    } else if (id === 'wifi') {
      await run(nmcliRadio('wifi', on))
    } else if (id === 'bluetooth') {
      await run(bluetoothctl('power', on ? 'on' : 'off'))
    } else {
      await setAirplane(on)
    }
  }

  async function defaultAudioId(target: 'sink' | 'source'): Promise<number> {
    const audio = await readAudio()
    const list = target === 'sink' ? audio?.sinks : audio?.sources
    const device = list?.find((d) => d.isDefault)
    if (!device) throw new Error(t('error.noDevice'))
    return device.id
  }

  function audioId(payload: unknown): number {
    const id = (payload as Partial<AudioTargetPayload> | null)?.id
    if (typeof id !== 'number' || !Number.isInteger(id) || id < 0)
      throw new Error('Invalid device id')
    return id
  }

  function profileName(payload: unknown): string {
    const profile = (payload as { profile?: unknown } | null)?.profile
    if (!isValidProfileName(profile)) throw new Error('Invalid power profile')
    return profile
  }

  function macOf(payload: unknown): string {
    const mac = (payload as Partial<MacPayload> | null)?.mac
    if (!isValidMac(mac)) throw new Error('Invalid Bluetooth address')
    return mac
  }

  async function connectKnown(name: string): Promise<void> {
    const known = await readKnownWifi()
    if (!known.includes(name)) throw new Error(t('error.unknownNetwork', { name }))
    await run(nmcliConnectKnown(name))
  }

  /** Creates a profile for a new WPA network; the secret travels only through a 0600 file. */
  async function connectNew(payload: unknown): Promise<void> {
    const p = (payload ?? {}) as Partial<WifiConnectNewPayload>
    const ssid = nonEmptyString(p.ssid, 'SSID')
    const kind = securityKind(typeof p.security === 'string' ? p.security : '')
    if (kind !== 'psk' && kind !== 'sae') throw new Error(t('error.unsupportedSecurity'))
    if (!isValidPassword(p.password)) throw new Error(t('error.invalidPassword'))
    const password = p.password

    // mktemp creates the file with mode 0600; writing keeps that mode.
    const file = (await run({ cmd: 'mktemp', args: ['-t', 'nuxy-wifi.XXXXXXXX'] })).trim()
    if (!file.startsWith('/') || /\s/.test(file)) throw new Error('mktemp returned an invalid path')
    let uuid: string | null = null
    try {
      await core.fs.writeFile(file, passwdFileContent(password))
      uuid = parseConAddUuid(await run(nmcliAddProfile(ssid, kind)))
      if (!uuid) throw new Error('nmcli did not report the new connection')
      await run(nmcliUpWithPasswdFile(uuid, file))
      uuid = null
    } finally {
      await core.fs
        .rm(file)
        .catch((err) => core.logger.error('quick-settings: temp file cleanup failed', err))
      if (uuid) {
        await run(nmcliDeleteUuid(uuid)).catch((err) =>
          core.logger.warn('quick-settings: could not remove failed profile', err)
        )
      }
    }
  }

  // ── inline ──────────────────────────────────────────────────────────────────

  function stateLabel(on: boolean): string {
    return t(on ? 'state.on' : 'state.off')
  }

  function toggleItem(id: ToggleId, on: boolean): EvalItem {
    return {
      id: EXT_ID,
      title: t('inline.toggle', {
        name: t(`toggles.${id}`),
        from: stateLabel(on),
        to: stateLabel(!on),
      }),
      subtitle: t('inline.subtitle'),
      icon: TOGGLE_ICONS[id],
      execute: { channel: 'qs:apply', payload: { kind: 'toggle', id, on: !on } },
      confidence: 0.9,
    }
  }

  function openItem(section: SectionToken, title: string, icon: string): EvalItem {
    return {
      id: EXT_ID,
      title,
      subtitle: t('inline.openSubtitle'),
      icon,
      execute: { channel: 'qs:open', payload: { section } },
      confidence: 0.6,
    }
  }

  async function currentToggle(id: ToggleId): Promise<boolean | null> {
    if (isGsettingsToggle(id)) {
      const res = await probe('gsettings', gsettingsGetArgs(id))
      return res && res.code === 0 ? gsettingsIsOn(id, res.stdout) : null
    }
    if (id === 'bluetooth') return readBluetoothPower()
    const radio = await readRadio()
    if (!radio) return null
    if (id === 'wifi') return (await readWifiDevice()) ? radio.wifi : null
    const bt = await readBluetoothPower()
    return !radio.wifi && !radio.wwan && bt !== true
  }

  async function itemsFor(intent: InlineIntent): Promise<EvalItem[]> {
    switch (intent.kind) {
      case 'toggle': {
        const on = await currentToggle(intent.id)
        return on === null ? [] : [toggleItem(intent.id, on)]
      }
      case 'wifi': {
        if (intent.arg) {
          const needle = normalize(intent.arg)
          const known = await readKnownWifi()
          return known
            .filter((name) => normalize(name).includes(needle))
            .slice(0, MAX_WIFI_ITEMS)
            .map((name) => ({
              id: EXT_ID,
              title: t('inline.connect', { name }),
              subtitle: t('inline.knownNetwork'),
              icon: 'wifi',
              execute: { channel: 'qs:apply', payload: { kind: 'wifi-connect', name } },
              confidence: 0.85,
            }))
        }
        const on = await currentToggle('wifi')
        if (on === null) return []
        return [toggleItem('wifi', on), openItem('wifi', t('inline.openWifi'), 'wifi')]
      }
      case 'power': {
        const profiles = await readPower()
        if (!profiles) return []
        const active = profiles.find((p) => p.active)
        const from = active ? t(`power.${active.name}`) : '—'
        const targets = profiles.filter(
          (p) => !p.active && (intent.profile === null || p.name === intent.profile)
        )
        if (targets.length === 0)
          return [openItem('power', t('inline.powerActive', { name: from }), 'gauge')]
        return targets.map((p) => ({
          id: EXT_ID,
          title: t('inline.power', { from, to: t(`power.${p.name}`) }),
          subtitle: t('inline.subtitle'),
          icon: 'gauge',
          execute: { channel: 'qs:apply', payload: { kind: 'power', profile: p.name } },
          confidence: 0.85,
        }))
      }
      case 'volume': {
        const audio = await readAudio()
        const list = intent.target === 'sink' ? audio?.sinks : audio?.sources
        const device = list?.find((d) => d.isDefault)
        if (!device) return []
        const prefix = intent.target === 'sink' ? 'volume' : 'mic'
        const now = volumePercent(device)
        if (intent.percent !== null) {
          return [
            {
              id: EXT_ID,
              title: t(`inline.${prefix}Set`, { percent: intent.percent }),
              subtitle: t('inline.volumeNow', { name: device.name, percent: now }),
              icon: intent.target === 'sink' ? 'volume' : 'mic',
              execute: {
                channel: 'qs:apply',
                payload: { kind: 'volume', target: intent.target, percent: intent.percent },
              },
              confidence: 0.9,
            },
          ]
        }
        return [
          {
            id: EXT_ID,
            title: t(device.muted ? `inline.${prefix}Unmute` : `inline.${prefix}Mute`),
            subtitle: t('inline.volumeNow', { name: device.name, percent: now }),
            icon: device.muted ? (intent.target === 'sink' ? 'volume' : 'mic') : 'volume-x',
            execute: { channel: 'qs:apply', payload: { kind: 'mute', target: intent.target } },
            confidence: 0.8,
          },
          openItem('audio', t('inline.openAudio'), intent.target === 'sink' ? 'volume' : 'mic'),
        ]
      }
    }
  }

  async function apply(payload: unknown): Promise<void> {
    const action = (payload ?? {}) as Partial<InlineAction> & Record<string, unknown>
    switch (action.kind) {
      case 'toggle':
        return setToggle(action)
      case 'power':
        await run(powerProfileSet(profileName(action)))
        return
      case 'volume': {
        const { target, percent } = action
        if (
          (target !== 'sink' && target !== 'source') ||
          typeof percent !== 'number' ||
          percent < 0 ||
          percent > 100
        ) {
          throw new Error('Invalid volume')
        }
        await run(wpctlSetVolume(await defaultAudioId(target), percent))
        return
      }
      case 'mute': {
        const { target } = action
        if (target !== 'sink' && target !== 'source') throw new Error('Invalid audio target')
        await run(wpctlToggleMute(await defaultAudioId(target)))
        return
      }
      case 'wifi-connect':
        return connectKnown(nonEmptyString(action.name, 'network'))
      default:
        throw new Error('Unknown action')
    }
  }

  // ── channels ────────────────────────────────────────────────────────────────

  core.ipc.handle(
    'eval',
    async (payload: unknown): Promise<{ items: EvalItem[] }> => {
      const p = (payload ?? {}) as Partial<ProviderEvalPayload>
      if (p.glance) return { items: [] }
      const intents = matchInline(p.text ?? '')
      if (intents.length === 0) return { items: [] }
      const groups = await Promise.all(
        intents.map((intent) =>
          itemsFor(intent).catch((err) => {
            core.logger.warn('quick-settings: inline lookup failed', err)
            return [] as EvalItem[]
          })
        )
      )
      return { items: groups.flat() }
    },
    { expose: 'public' }
  )

  // Non-destructive, validated actions for the omnibar items.
  core.ipc.handle('qs:apply', async (payload: unknown): Promise<void> => apply(payload), {
    expose: 'public',
  })

  core.ipc.handle(
    'qs:open',
    async (payload: unknown): Promise<OpenToolResult> => {
      const section = (payload as Partial<OpenSectionPayload> | null)?.section
      if (!isSectionToken(section)) throw new Error('Invalid section')
      return { toolId: EXT_ID, query: `@${section}` }
    },
    { expose: 'public' }
  )

  core.ipc.handle('state', async (payload: unknown): Promise<QuickSettingsSnapshot> => {
    const snap = await snapshot(Boolean((payload as StatePayload | null)?.rescan))
    lastSnapshot = snap
    return snap
  })

  // The last snapshot, answered at once so the tool opens with its rows instead of a
  // loading screen that is swapped for the list ~200 ms later (a full layout shift).
  // The tool still asks `state` right after and replaces it with fresh values.
  core.ipc.handle('cached', async (): Promise<QuickSettingsSnapshot | null> => lastSnapshot)

  // Warm the cache now (the worker starts with the app), so even the first open is instant.
  void snapshot(false)
    .then((snap) => {
      lastSnapshot ??= snap
    })
    .catch((err: unknown) => core.logger.warn('quick-settings: warm-up failed', err))

  core.ipc.handle('toggle', async (payload: unknown): Promise<void> => setToggle(payload))

  core.ipc.handle('power:set', async (payload: unknown): Promise<void> => {
    await run(powerProfileSet(profileName(payload)))
  })

  core.ipc.handle('audio:default', async (payload: unknown): Promise<void> => {
    await run(wpctlSetDefault(audioId(payload)))
  })

  core.ipc.handle('audio:volume', async (payload: unknown): Promise<void> => {
    const percent = (payload as Partial<VolumePayload> | null)?.percent
    if (typeof percent !== 'number' || !Number.isFinite(percent)) throw new Error('Invalid volume')
    await run(wpctlSetVolume(audioId(payload), percent))
  })

  core.ipc.handle('audio:mute', async (payload: unknown): Promise<void> => {
    await run(wpctlToggleMute(audioId(payload)))
  })

  core.ipc.handle('wifi:details', async (): Promise<WifiDetails | null> => {
    const device = await readWifiDevice()
    if (!device) return null
    const { cmd, args } = nmcliDevShow(device)
    return parseDevShow(await run({ cmd, args }))
  })

  core.ipc.handle('wifi:connect', async (payload: unknown): Promise<{ needsPassword: boolean }> => {
    const ssid = nonEmptyString((payload as Partial<WifiConnectPayload> | null)?.ssid, 'SSID')
    const known = await readKnownWifi()
    if (known.includes(ssid)) {
      await run(nmcliConnectKnown(ssid))
      return { needsPassword: false }
    }
    const radio = await readRadio()
    const list = radio?.wifi
      ? await probe(nmcliWifiList(false).cmd, nmcliWifiList(false).args)
      : null
    const network = list
      ? parseWifiList(list.stdout, known).find((n) => n.ssid === ssid)
      : undefined
    const kind = securityKind(network?.security ?? '')
    if (kind === 'open') {
      await run(nmcliConnectOpen(ssid))
      return { needsPassword: false }
    }
    if (kind === 'psk' || kind === 'sae') return { needsPassword: true }
    throw new Error(t('error.unsupportedSecurity'))
  })

  core.ipc.handle('wifi:connectNew', async (payload: unknown): Promise<void> => connectNew(payload))

  // Destructive: private, reached only after a hold-Delete in the tool.
  core.ipc.handle('wifi:forget', async (payload: unknown): Promise<void> => {
    const ssid = nonEmptyString((payload as Partial<WifiConnectPayload> | null)?.ssid, 'SSID')
    if (!(await readKnownWifi()).includes(ssid))
      throw new Error(t('error.unknownNetwork', { name: ssid }))
    await run(nmcliForget(ssid))
  })

  core.ipc.handle('vpn:up', async (payload: unknown): Promise<void> => {
    await run(nmcliVpnUp(await vpnUuid(payload)))
  })

  core.ipc.handle('vpn:down', async (payload: unknown): Promise<void> => {
    await run(nmcliVpnDown(await vpnUuid(payload)))
  })

  /**
   * Ctrl+K start / stop of a wg-quick tunnel. systemd asks polkit, so a password
   * dialog may wait longer than an IPC call may take: this returns at once and
   * the outcome shows up as `tunnelOp` in the next state.
   */
  core.ipc.handle('tunnel:set', async (payload: unknown): Promise<{ id: number }> => {
    const { name, on } = (payload as Partial<TunnelPayload> | null) ?? {}
    if (!isValidTunnelName(name) || typeof on !== 'boolean') throw new Error('Invalid tunnel')
    if (tunnelOp?.state === 'pending') throw new Error(t('error.tunnelBusy'))
    if (!(await readTunnels()).some((x) => x.name === name)) throw new Error('Unknown tunnel')
    const { cmd, args } = systemctlTunnel(name, on)
    const id = ++tunnelOpId
    tunnelOp = { id, name, on, state: 'pending' }
    let output = ''
    const handle = core.shell.spawn(cmd, args)
    handle.onData((data: string) => {
      output += data
    })
    handle.onClose((code: number | null) => {
      if (tunnelOp?.id !== id) return
      tunnelOp =
        code === 0
          ? null
          : {
              id,
              name,
              on,
              state: 'failed',
              error: output.trim() || `systemctl exited with code ${code}`,
            }
    })
    return { id }
  })

  core.ipc.handle('bt:connect', async (payload: unknown): Promise<void> => {
    await run(bluetoothctl('connect', macOf(payload)))
  })

  core.ipc.handle('bt:disconnect', async (payload: unknown): Promise<void> => {
    await run(bluetoothctl('disconnect', macOf(payload)))
  })

  core.ipc.handle('bt:remove', async (payload: unknown): Promise<void> => {
    await run(bluetoothctl('remove', macOf(payload)))
  })

  core.ipc.handle('openSettings', async (payload: unknown): Promise<void> => {
    const page = (payload as { page?: unknown } | null)?.page
    if (typeof page !== 'string' || !(SETTINGS_PAGES as readonly string[]).includes(page)) {
      throw new Error('Invalid settings page')
    }
    const handle = core.shell.spawn('gnome-control-center', [page])
    handle.onClose((code) => {
      if (code) core.logger.warn(`quick-settings: gnome-control-center exited with ${code}`)
    })
  })
}
