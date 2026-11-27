import type { CheckResult, Verdict } from '../types.ts'
import { readResults } from '../../shared/check-runner.ts'
import { LIMITS } from './thresholds.ts'

export const QUICK_SETTINGS_ID = 'com.nuxy.quick-settings'
export const SPEED_TEST_ID = 'com.nuxy.speed-test'
/** The captive portal probe; a browser opening it is redirected to the portal. */
export const CAPTIVE_URL = 'http://cp.cloudflare.com/'

const round = (n: number) => Math.round(n)

/** The first matching rule, in the order of the README "Diagnosis" table. */
export function diagnose(results: readonly CheckResult[]): Verdict {
  const r = readResults(results)
  const failed = (id: Parameters<typeof r.status>[0]) => r.status(id) === 'fail'
  const works = (id: Parameters<typeof r.status>[0]) =>
    r.status(id) === 'pass' || r.status(id) === 'warn'

  if (failed('interface')) {
    return {
      rule: 'offline',
      params: {},
      nextStep: { kind: 'openTool', toolId: QUICK_SETTINGS_ID, query: '@wifi' },
    }
  }

  if (failed('captive')) {
    const location = r.str('captive', 'location')
    const url = location && /^https?:\/\//i.test(location) ? location : CAPTIVE_URL
    return { rule: 'captive', params: {}, nextStep: { kind: 'openPortal', url } }
  }

  if (
    r.detail('clock', 'synced') === false &&
    failed('https') &&
    r.str('https', 'error') === 'tls'
  ) {
    return {
      rule: 'clock',
      params: {},
      nextStep: { kind: 'copyCommand', command: 'timedatectl set-ntp true' },
    }
  }

  const wifi = r.str('link', 'kind') === 'wifi'
  const signal = r.num('link', 'signal')
  if (wifi && signal !== null && signal < LIMITS.link.wifiFailSignal) {
    return { rule: 'weakWifi', params: { signal } }
  }

  if (failed('gateway')) {
    return { rule: 'gatewayLoss', params: { loss: round(r.num('gateway', 'lossPct') ?? 100) } }
  }

  const neighbours = r.num('link', 'neighbours') ?? 0
  const gatewayJitter = r.num('gateway', 'jitterMs') ?? 0
  if (
    wifi &&
    r.str('link', 'band') === '2.4' &&
    neighbours >= LIMITS.link.crowdedNeighbours &&
    gatewayJitter > LIMITS.gateway.warnJitterMs
  ) {
    return {
      rule: 'crowdedWifi',
      params: { channel: r.num('link', 'channel') ?? 0, neighbours },
    }
  }

  if (failed('internet')) {
    const params: Record<string, number> = { loss: round(r.num('internet', 'lossPct') ?? 100) }
    const ms = r.num('internet', 'medianMs')
    if (ms !== null) params.ms = round(ms)
    return { rule: 'beyondRouter', params }
  }

  const sysFailures = r.num('dnsSystem', 'failures') ?? 0
  // "Not answering" needs at least half the lookups to fail; one lost lookup is not that.
  const dnsDown = sysFailures * 2 >= (r.num('dnsSystem', 'lookups') ?? 5)
  if (failed('dnsSystem') && dnsDown && works('dnsPublic')) {
    return { rule: 'dnsDown', params: {} }
  }

  const sysMs = r.num('dnsSystem', 'medianMs')
  const pubMs = works('dnsPublic') ? r.num('dnsPublic', 'medianMs') : null
  if (sysMs !== null && !dnsDown && r.status('dnsSystem') !== 'pass') {
    if (pubMs !== null && sysMs >= LIMITS.dns.slowFactor * pubMs) {
      return { rule: 'dnsSlow', params: { system: round(sysMs), public: round(pubMs) } }
    }
    if (pubMs === null && failed('dnsSystem')) {
      return { rule: 'dnsSlow', params: { system: round(sysMs) } }
    }
  }

  if (failed('https') && works('internet')) {
    const via = r.str('vpn', 'proxy') ?? r.str('vpn', 'vpnDev') ?? ''
    return { rule: 'tlsFails', params: { via } }
  }

  if (r.status('ipv6') === 'warn') return { rule: 'ipv6Broken', params: {} }

  if (failed('mtu')) {
    const mtu = r.num('mtu', 'mtu') ?? 0
    const dev = r.str('vpn', 'vpnDev') ?? r.str('interface', 'dev') ?? '<interface>'
    return {
      rule: 'mtuLow',
      params: { mtu },
      nextStep: { kind: 'copyCommand', command: `sudo ip link set dev ${dev} mtu ${mtu}` },
    }
  }

  const other = results.find((x) => x.status === 'fail')
  if (other) return { rule: 'someFailed', params: { check: other.id } }

  return {
    rule: 'healthy',
    params: {},
    nextStep: { kind: 'openTool', toolId: SPEED_TEST_ID, query: '' },
  }
}
