import type { CheckId, CheckResult } from '../types.ts'

/** A finished run on a healthy Ethernet connection. */
export function healthyResults(): CheckResult[] {
  return [
    {
      id: 'interface',
      status: 'pass',
      details: {
        dev: 'eno1',
        kind: 'ethernet',
        gateway: '192.0.2.1',
        ipv4: '192.0.2.152',
        ipv6: null,
        mac: '02:00:5e:00:53:01',
        mtu: 1500,
        routes: 1,
      },
    },
    { id: 'link', status: 'pass', details: { kind: 'ethernet', speedMbps: 1000, duplex: 'full' } },
    { id: 'clock', status: 'pass', details: { synced: true } },
    { id: 'vpn', status: 'pass', details: { vpn: null, vpnDev: null, proxy: null } },
    {
      id: 'gateway',
      status: 'pass',
      details: {
        host: '192.0.2.1',
        sent: 20,
        received: 20,
        lossPct: 0,
        medianMs: 0.4,
        jitterMs: 0.1,
        minMs: 0.3,
        maxMs: 0.5,
      },
    },
    {
      id: 'dnsSystem',
      status: 'pass',
      details: { lookups: 5, failures: 0, medianMs: 20, servers: '192.0.2.1' },
    },
    {
      id: 'dnsPublic',
      status: 'pass',
      details: { server: '1.1.1.1', lookups: 5, failures: 0, medianMs: 12 },
    },
    {
      id: 'internet',
      status: 'pass',
      details: {
        host: '1.1.1.1',
        sent: 20,
        received: 20,
        lossPct: 0,
        medianMs: 8.2,
        jitterMs: 0.3,
        minMs: 7.8,
        maxMs: 8.7,
      },
    },
    {
      id: 'https',
      status: 'pass',
      details: { ipMs: 60, namedMs: 80, ms: 80, error: null, errorCode: null },
    },
    { id: 'captive', status: 'pass', details: { status: 204, location: null } },
    { id: 'ipv6', status: 'skipped', reason: 'noIpv6', details: { address: null, ms: null } },
    { id: 'mtu', status: 'pass', details: { payload: 1472, mtu: 1500, probes: 1 } },
  ]
}

/** `results` with check `id` changed: `details` are merged, other fields replaced. */
export function patch(
  results: CheckResult[],
  id: CheckId,
  change: Partial<Omit<CheckResult, 'id'>>
): CheckResult[] {
  return results.map((r) =>
    r.id === id ? { ...r, ...change, details: { ...r.details, ...change.details } } : r
  )
}

/** Wi-Fi instead of Ethernet. */
export function onWifi(results: CheckResult[], wifi: Record<string, number | string> = {}) {
  return patch(patch(results, 'interface', { details: { dev: 'wlan0', kind: 'wifi' } }), 'link', {
    details: {
      kind: 'wifi',
      ssid: 'Home',
      signal: 72,
      channel: 36,
      freqMhz: 5180,
      band: '5',
      rateMbps: 540,
      security: 'WPA2',
      neighbours: 0,
      speedMbps: null,
      duplex: null,
      ...wifi,
    },
  })
}
