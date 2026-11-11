import type { BluetoothDevice } from '../types.ts'
import type { Command } from './command.ts'

const MAC_RE = /^[0-9A-F]{2}(?::[0-9A-F]{2}){5}$/i

export function isValidMac(mac: unknown): mac is string {
  return typeof mac === 'string' && MAC_RE.test(mac)
}

/** Parses `bluetoothctl show`; null when there is no adapter. */
export function parseBluetoothShow(output: string): { powered: boolean } | null {
  if (!/^Controller\s/m.test(output)) return null
  return { powered: /^\s*Powered:\s*yes\s*$/m.test(output) }
}

/** Parses `bluetoothctl devices Paired` ("Device MAC Name"). */
export function parsePairedDevices(output: string): Array<{ mac: string; name: string }> {
  const devices: Array<{ mac: string; name: string }> = []
  for (const line of output.split('\n')) {
    const m = /^Device\s+([0-9A-F:]{17})\s+(.*)$/i.exec(line.trim())
    if (m) devices.push({ mac: m[1].toUpperCase(), name: m[2].trim() || m[1] })
  }
  return devices
}

function field(output: string, name: string): string | null {
  const m = new RegExp(`^\\s*${name}:\\s*(.*?)\\s*$`, 'm').exec(output)
  return m ? m[1] : null
}

/** Parses `bluetoothctl info MAC`. */
export function parseBluetoothInfo(output: string): BluetoothDevice | null {
  const mac = /^Device\s+([0-9A-F:]{17})/im.exec(output)?.[1]
  if (!mac) return null
  const battery = /Battery Percentage:\s*0x[0-9a-f]+\s*\((\d+)\)/i.exec(output)
  return {
    mac: mac.toUpperCase(),
    name: field(output, 'Alias') ?? field(output, 'Name') ?? mac,
    connected: field(output, 'Connected') === 'yes',
    paired: field(output, 'Paired') === 'yes',
    trusted: field(output, 'Trusted') === 'yes',
    battery: battery ? Number(battery[1]) : null,
    icon: field(output, 'Icon'),
  }
}

export type BluetoothVerb = 'connect' | 'disconnect' | 'remove'

export function bluetoothctl(verb: BluetoothVerb | 'power', arg: string): Command {
  if (verb === 'power') {
    if (arg !== 'on' && arg !== 'off') throw new Error(`Invalid power state: ${arg}`)
    return { cmd: 'bluetoothctl', args: ['power', arg] }
  }
  if (!isValidMac(arg)) throw new Error(`Invalid Bluetooth address: ${String(arg)}`)
  return { cmd: 'bluetoothctl', args: [verb, arg.toUpperCase()] }
}
