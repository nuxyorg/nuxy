import type { VpnConnection, WifiDetails, WifiNetwork, WifiSecurityKind } from '../types.ts'
import type { Command } from './command.ts'

/** Seconds nmcli waits for an activation before giving up. */
const WAIT_KNOWN = '30'
const WAIT_NEW = '45'

/** Splits one `nmcli -t -e yes` line on unescaped `:`, unescaping `\:` and `\\`. */
export function splitTerse(line: string): string[] {
  const fields: string[] = []
  let current = ''
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '\\' && i + 1 < line.length) {
      current += line[i + 1]
      i++
    } else if (ch === ':') {
      fields.push(current)
      current = ''
    } else {
      current += ch
    }
  }
  fields.push(current)
  return fields
}

function lines(output: string): string[] {
  return output.split('\n').filter((l) => l.trim() !== '')
}

function toInt(value: string | undefined): number | null {
  const n = Number.parseInt(value ?? '', 10)
  return Number.isFinite(n) ? n : null
}

/**
 * Parses `nmcli -t -e yes -f IN-USE,SSID,SIGNAL,SECURITY,CHAN,FREQ dev wifi list`.
 * Hidden networks are dropped and access points of the same SSID are merged
 * (the in-use / strongest one wins). Sorted: in use first, then by signal.
 */
export function parseWifiList(output: string, known: readonly string[] = []): WifiNetwork[] {
  const knownSet = new Set(known)
  const bySsid = new Map<string, WifiNetwork>()
  for (const line of lines(output)) {
    const [inUse, ssid, signal, security, chan, freq] = splitTerse(line)
    if (!ssid || ssid === '--') continue
    const net: WifiNetwork = {
      ssid,
      signal: toInt(signal) ?? 0,
      security: security === '--' ? '' : (security ?? '').trim(),
      channel: toInt(chan),
      frequency: toInt(freq),
      inUse: (inUse ?? '').trim() === '*',
      known: knownSet.has(ssid),
    }
    const prev = bySsid.get(ssid)
    if (!prev) bySsid.set(ssid, net)
    else if (net.inUse || (!prev.inUse && net.signal > prev.signal)) bySsid.set(ssid, net)
  }
  return [...bySsid.values()].sort(
    (a, b) => Number(b.inUse) - Number(a.inUse) || b.signal - a.signal
  )
}

/** Saved Wi-Fi profile names from `nmcli -t -f NAME,TYPE con show`, sorted. */
export function parseKnownWifi(output: string): string[] {
  const names: string[] = []
  for (const line of lines(output)) {
    const fields = splitTerse(line)
    const type = fields[fields.length - 1]
    if (type === '802-11-wireless' || type === 'wifi') names.push(fields.slice(0, -1).join(':'))
  }
  return names.sort((a, b) => a.localeCompare(b))
}

export interface RadioState {
  wifiHw: boolean
  wifi: boolean
  wwanHw: boolean
  wwan: boolean
}

/** Parses `nmcli -t radio` (`WIFI-HW:WIFI:WWAN-HW:WWAN`). */
export function parseRadio(output: string): RadioState | null {
  const line = lines(output)[0]
  if (!line) return null
  const [wifiHw, wifi, wwanHw, wwan] = splitTerse(line.trim())
  const on = (v: string | undefined): boolean => v === 'enabled'
  return { wifiHw: on(wifiHw), wifi: on(wifi), wwanHw: on(wwanHw), wwan: on(wwan) }
}

/** First Wi-Fi interface from `nmcli -t -f DEVICE,TYPE dev`. */
export function parseWifiDevice(output: string): string | null {
  for (const line of lines(output)) {
    const [device, type] = splitTerse(line)
    if (type === 'wifi' && device) return device
  }
  return null
}

/** Parses `nmcli -t -f GENERAL.CONNECTION,IP4.ADDRESS,IP4.GATEWAY,IP4.DNS dev show DEV`. */
export function parseDevShow(output: string): WifiDetails {
  const details: WifiDetails = { connection: null, addresses: [], gateway: null, dns: [] }
  for (const line of lines(output)) {
    const idx = line.indexOf(':')
    if (idx < 0) continue
    const key = line.slice(0, idx).replace(/\[\d+\]$/, '')
    const value = line.slice(idx + 1).trim()
    if (!value || value === '--') continue
    if (key === 'GENERAL.CONNECTION') details.connection = value
    else if (key === 'IP4.ADDRESS') details.addresses.push(value)
    else if (key === 'IP4.GATEWAY') details.gateway = value
    else if (key === 'IP4.DNS') details.dns.push(value)
  }
  return details
}

/** Which connect flow a SECURITY value needs. */
export function securityKind(security: string): WifiSecurityKind {
  const s = security.trim().toUpperCase()
  if (!s || s === '--') return 'open'
  if (s.includes('802.1X')) return 'enterprise'
  if (s.includes('WPA1') || s.includes('WPA2')) return 'psk'
  if (s.includes('WPA3') || s.includes('SAE')) return 'sae'
  if (s.includes('WEP')) return 'wep'
  return 'psk'
}

/** WPA passphrases are 8–63 characters (64 = raw hex key); no line breaks. */
export function isValidPassword(password: unknown): password is string {
  return (
    typeof password === 'string' &&
    password.length >= 8 &&
    password.length <= 64 &&
    !/[\r\n]/.test(password)
  )
}

/** Content of the `passwd-file` handed to `nmcli connection up`. */
export function passwdFileContent(password: string): string {
  return `802-11-wireless-security.psk:${password}\n`
}

/** UUID from "Connection 'X' (UUID) successfully added." */
export function parseConAddUuid(output: string): string | null {
  return /\(([0-9a-f-]{36})\)\s+successfully added/i.exec(output)?.[1] ?? null
}

export function nmcliRadio(radio: 'wifi' | 'wwan' | 'all', on: boolean): Command {
  return { cmd: 'nmcli', args: ['radio', radio, on ? 'on' : 'off'] }
}

export function nmcliConnectKnown(name: string): Command {
  return { cmd: 'nmcli', args: ['--wait', WAIT_KNOWN, 'connection', 'up', 'id', name] }
}

export function nmcliConnectOpen(ssid: string): Command {
  return { cmd: 'nmcli', args: ['--wait', WAIT_KNOWN, 'device', 'wifi', 'connect', ssid] }
}

export function nmcliForget(name: string): Command {
  return { cmd: 'nmcli', args: ['connection', 'delete', 'id', name] }
}

export function nmcliDeleteUuid(uuid: string): Command {
  return { cmd: 'nmcli', args: ['connection', 'delete', 'uuid', uuid] }
}

/** Creates a WPA profile without a secret; the secret arrives via passwd-file on `up`. */
export function nmcliAddProfile(ssid: string, kind: 'psk' | 'sae'): Command {
  return {
    cmd: 'nmcli',
    args: [
      'connection',
      'add',
      'type',
      'wifi',
      'con-name',
      ssid,
      'ssid',
      ssid,
      'wifi-sec.key-mgmt',
      kind === 'sae' ? 'sae' : 'wpa-psk',
    ],
  }
}

export function nmcliUpWithPasswdFile(uuid: string, file: string): Command {
  return {
    cmd: 'nmcli',
    args: ['--wait', WAIT_NEW, 'connection', 'up', 'uuid', uuid, 'passwd-file', file],
  }
}

export const NMCLI_WIFI_FIELDS = 'IN-USE,SSID,SIGNAL,SECURITY,CHAN,FREQ'

export function nmcliWifiList(rescan: boolean): Command {
  return {
    cmd: 'nmcli',
    args: [
      '-t',
      '-e',
      'yes',
      '-f',
      NMCLI_WIFI_FIELDS,
      'device',
      'wifi',
      'list',
      '--rescan',
      rescan ? 'yes' : 'no',
    ],
  }
}

export function nmcliDevShow(device: string): Command {
  return {
    cmd: 'nmcli',
    args: [
      '-t',
      '-f',
      'GENERAL.CONNECTION,IP4.ADDRESS,IP4.GATEWAY,IP4.DNS',
      'device',
      'show',
      device,
    ],
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isValidUuid(uuid: unknown): uuid is string {
  return typeof uuid === 'string' && UUID_RE.test(uuid)
}

export const NMCLI_CONNECTION_FIELDS = 'NAME,UUID,TYPE,ACTIVE,FILENAME'

/** `nmcli -t -e yes -f NAME,UUID,TYPE,ACTIVE,FILENAME connection show`. */
export function nmcliConnectionList(): Command {
  return {
    cmd: 'nmcli',
    args: ['-t', '-e', 'yes', '-f', NMCLI_CONNECTION_FIELDS, 'connection', 'show'],
  }
}

/**
 * Saved VPN and WireGuard profiles from {@link nmcliConnectionList}: active first, then by name.
 *
 * "External" connections NetworkManager only mirrors (a `wg-quick` tunnel, Docker
 * bridges) live in memory under `/run/NetworkManager/`, saved profiles under
 * `/etc/` (or `/usr/lib/`). Taking an external one down strips the interface's
 * address and routes behind its owner's back, and NetworkManager then forgets it,
 * so rows under `/run/` (or without a file) are skipped.
 */
export function parseVpnList(output: string): VpnConnection[] {
  const out: VpnConnection[] = []
  for (const line of lines(output)) {
    const [name, uuid, type, active, filename] = splitTerse(line)
    if ((type !== 'vpn' && type !== 'wireguard') || !name || !uuid) continue
    if (!filename || filename.startsWith('/run/')) continue
    out.push({ name, uuid, type, active: active === 'yes', managedBy: 'networkmanager' })
  }
  return out.sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name))
}

function checkedUuid(uuid: string): string {
  if (!isValidUuid(uuid)) throw new Error('Invalid connection id')
  return uuid
}

export function nmcliVpnUp(uuid: string): Command {
  return {
    cmd: 'nmcli',
    args: ['--wait', WAIT_KNOWN, 'connection', 'up', 'uuid', checkedUuid(uuid)],
  }
}

export function nmcliVpnDown(uuid: string): Command {
  return { cmd: 'nmcli', args: ['connection', 'down', 'uuid', checkedUuid(uuid)] }
}
