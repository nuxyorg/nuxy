import type { NetCounters } from '../types.ts'

/** Loopback, bridges and container / VM links: their traffic is local or counted twice. */
const VIRTUAL = /^(?:lo$|veth|br-|docker|virbr|vnet|podman|cni|flannel|cali|vxlan|tap)/

export function isRealInterface(name: string): boolean {
  return !VIRTUAL.test(name)
}

/** `/proc/net/dev` → received / sent bytes of real interfaces. */
export function parseNetDev(text: string): NetCounters[] {
  const out: NetCounters[] = []
  for (const line of text.split('\n')) {
    const colon = line.indexOf(':')
    if (colon < 0) continue
    const name = line.slice(0, colon).trim()
    if (!name || name.includes('|') || !isRealInterface(name)) continue
    const f = line
      .slice(colon + 1)
      .trim()
      .split(/\s+/)
      .map(Number)
    if (f.length < 9) continue
    out.push({ name, rxBytes: f[0] || 0, txBytes: f[8] || 0 })
  }
  return out
}
