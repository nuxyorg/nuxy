import type { InterfaceKind } from '../types.ts'

export interface DefaultRoute {
  dev: string
  /** Null for a point-to-point route (e.g. a WireGuard default route). */
  gateway: string | null
  metric: number
}

export interface InterfaceAddr {
  dev: string
  up: boolean
  mac: string | null
  mtu: number | null
  ipv4: string[]
  ipv6Global: string[]
}

function parseJsonArray(text: string): Record<string, unknown>[] {
  try {
    const data: unknown = JSON.parse(text)
    return Array.isArray(data)
      ? data.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
      : []
  } catch {
    return []
  }
}

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)

/** Container / VM bridges, veth pairs and loopback: never the way out. */
export function isVirtualInterface(dev: string): boolean {
  return /^(lo|docker\d*|br-|virbr|veth|vnet|podman|cni|flannel)/.test(dev)
}

const VPN_PREFIXES: Array<[RegExp, string]> = [
  [/^wg/, 'wireguard'],
  [/^tailscale/, 'tailscale'],
  [/^proton/, 'proton'],
  [/^(tun|tap)/, 'tun'],
]

export function vpnKind(dev: string): string | null {
  return VPN_PREFIXES.find(([re]) => re.test(dev))?.[1] ?? null
}

/** From the interface name: `wl*` is Wi-Fi, known VPN prefixes are VPN, the rest Ethernet. */
export function interfaceKind(dev: string): InterfaceKind {
  if (vpnKind(dev)) return 'vpn'
  if (/^wl/.test(dev)) return 'wifi'
  return 'ethernet'
}

/** `ip -j route show default` → usable default routes, lowest metric first. */
export function parseDefaultRoutes(json: string): DefaultRoute[] {
  return parseJsonArray(json)
    .filter((r) => r.dst === 'default' && typeof r.dev === 'string')
    .filter((r) => !isVirtualInterface(r.dev as string))
    .filter((r) => !(Array.isArray(r.flags) && r.flags.includes('linkdown')))
    .map((r) => ({
      dev: r.dev as string,
      gateway: str(r.gateway),
      metric: typeof r.metric === 'number' ? r.metric : 0,
    }))
    .sort((a, b) => a.metric - b.metric)
}

/** The route in use, and whether another one has the same metric (unpredictable choice). */
export function pickDefaultRoute(routes: DefaultRoute[]): {
  route: DefaultRoute | null
  tied: boolean
} {
  const route = routes[0] ?? null
  const tied = !!route && routes.filter((r) => r.metric === route.metric).length > 1
  return { route, tied }
}

/** `ip -j route get <target>` → the interface (and gateway) that target goes through. */
export function parseRouteGet(json: string): { dev: string; gateway: string | null } | null {
  const r = parseJsonArray(json)[0]
  const dev = str(r?.dev)
  return dev ? { dev, gateway: str(r.gateway) } : null
}

/** `ip -j addr show <dev>` → its state and addresses; null when the device is not listed. */
export function parseAddr(json: string, dev: string): InterfaceAddr | null {
  const i = parseJsonArray(json).find((x) => x.ifname === dev)
  if (!i) return null
  const info = Array.isArray(i.addr_info) ? (i.addr_info as Record<string, unknown>[]) : []
  const flags = Array.isArray(i.flags) ? (i.flags as unknown[]) : []
  const local = (family: string, global: boolean) =>
    info
      .filter((a) => a.family === family && (!global || a.scope === 'global'))
      .map((a) => str(a.local))
      .filter((a): a is string => a !== null)
  return {
    dev,
    up: flags.includes('LOWER_UP') || i.operstate === 'UP',
    mac: i.link_type === 'ether' ? str(i.address) : null,
    mtu: typeof i.mtu === 'number' ? i.mtu : null,
    ipv4: local('inet', false),
    ipv6Global: local('inet6', true),
  }
}
