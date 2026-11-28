import type { Command } from './command.ts'

/** A WireGuard tunnel run by `wg-quick@<name>.service` (not NetworkManager). */
export interface WgQuickTunnel {
  name: string
  active: boolean
}

/** Loaded `wg-quick@` instances, including stopped ones that are enabled. */
export const WG_QUICK_LIST: Command = {
  cmd: 'systemctl',
  args: [
    'list-units',
    '--all',
    '--plain',
    '--no-legend',
    '--no-pager',
    '--type=service',
    'wg-quick@*',
  ],
}

/** Linux interface names: 1–15 characters, no `/` or whitespace (wg-quick also allows `=+.-_`). */
export function isValidTunnelName(name: unknown): name is string {
  return typeof name === 'string' && /^[A-Za-z0-9_=+.-]{1,15}$/.test(name) && name !== '.'
}

/** Parses {@link WG_QUICK_LIST}: `UNIT LOAD ACTIVE SUB DESCRIPTION…`. */
export function parseWgQuickUnits(output: string): WgQuickTunnel[] {
  const out: WgQuickTunnel[] = []
  for (const line of output.split('\n')) {
    const [unit, load, active] = line.trim().split(/\s+/)
    const name = /^wg-quick@(.+)\.service$/.exec(unit ?? '')?.[1]
    if (!name || load !== 'loaded' || !isValidTunnelName(name)) continue
    out.push({ name, active: active === 'active' })
  }
  return out
}

/** `systemctl start|stop wg-quick@<name>.service`; systemd asks polkit for the password. */
export function systemctlTunnel(name: string, on: boolean): Command {
  if (!isValidTunnelName(name)) throw new Error('Invalid tunnel name')
  return { cmd: 'systemctl', args: [on ? 'start' : 'stop', `wg-quick@${name}.service`] }
}
