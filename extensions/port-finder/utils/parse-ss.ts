import type { Exposure, Proto, Socket, SocketOwner } from '../types.ts'

const STATES = new Set(['LISTEN', 'UNCONN', 'ESTAB'])
/** `users:((…),(…))`, up to the `))` that ends it. */
const USERS = /users:\((\(.*?\))\)(?=\s|$)/
const OWNER = /\("(.*?)",pid=(\d+),fd=(\d+)\)/g

function parseOwners(list: string): SocketOwner[] {
  const out: SocketOwner[] = []
  for (const m of list.matchAll(OWNER)) {
    out.push({ name: m[1], pid: Number(m[2]), fd: Number(m[3]) })
  }
  return out
}

/** `127.0.0.53%lo:53`, `[::1]%lo:47783`, `*:1716` → address, interface, port. */
function parseLocal(s: string): { address: string; iface: string | null; port: number } | null {
  const colon = s.lastIndexOf(':')
  if (colon <= 0) return null
  const port = Number(s.slice(colon + 1))
  if (!Number.isInteger(port) || port < 0 || port > 65535) return null
  let host = s.slice(0, colon)
  let iface: string | null = null
  const pct = host.lastIndexOf('%')
  if (pct > host.lastIndexOf(']')) {
    iface = host.slice(pct + 1) || null
    host = host.slice(0, pct)
  }
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1)
  if (!host) return null
  return { address: host, iface, port }
}

function field(rest: string, name: string): string | null {
  const m = new RegExp(`(?:^|\\s)${name}:(\\S+)`).exec(rest)
  return m ? m[1] : null
}

/**
 * Parses `ss -Htulnpe` (or `ss -Htlnp`) output. With `-e`, `ss` prints `uid:` only when it is
 * not 0, so a line with `ino:` but no `uid:` belongs to root.
 */
export function parseSs(stdout: string): Socket[] {
  const out: Socket[] = []
  for (const raw of stdout.split('\n')) {
    let line = raw.trim()
    if (!line) continue
    let owners: SocketOwner[] = []
    const users = USERS.exec(line)
    if (users) {
      owners = parseOwners(users[1])
      line = line.slice(0, users.index) + line.slice(users.index + users[0].length)
    }
    const tokens = line.split(/\s+/)
    let proto: Proto = 'tcp'
    if (tokens[0] === 'tcp' || tokens[0] === 'udp') proto = tokens.shift() as Proto
    if (!STATES.has(tokens[0]) || tokens.length < 5) continue
    const local = parseLocal(tokens[3])
    if (!local) continue
    const rest = tokens.slice(5).join(' ')
    const ino = field(rest, 'ino')
    const uidText = field(rest, 'uid')
    const cgroup = field(rest, 'cgroup')
    const inode = ino !== null && /^\d+$/.test(ino) ? Number(ino) : null
    out.push({
      proto,
      ...local,
      owners,
      uid: uidText !== null ? Number(uidText) : inode !== null ? 0 : null,
      inode,
      cgroup: cgroup && cgroup.startsWith('/') ? cgroup : null,
    })
  }
  return out
}

/** `local` when only this machine can connect (loopback), else `network`. */
export function exposureOf(address: string, iface: string | null): Exposure {
  if (iface === 'lo') return 'local'
  const a = address.toLowerCase().replace(/^::ffff:/, '')
  if (a === '::1' || /^127\./.test(a)) return 'local'
  return 'network'
}

/** Established TCP connections whose local port is one of `ports` (`ss -Htn state established`). */
export function countEstablished(stdout: string, ports: readonly number[]): number {
  const wanted = new Set(ports)
  let n = 0
  for (const line of stdout.split('\n')) {
    const tokens = line.trim().split(/\s+/)
    if (tokens.length < 4) continue
    const local = parseLocal(tokens[2])
    if (local && wanted.has(local.port)) n++
  }
  return n
}
