import { describe, it, expect } from 'vitest'
import { diagnose } from '../utils/diagnose.ts'
import { healthyResults, onWifi, patch } from './helpers.ts'
import type { CheckResult } from '../types.ts'

const ok = healthyResults
const offline = (r: CheckResult[]): CheckResult[] =>
  r.map((x) =>
    x.id === 'interface'
      ? { ...x, status: 'fail' as const, details: { ...x.details, gateway: null } }
      : ['clock', 'vpn'].includes(x.id)
        ? x
        : { ...x, status: 'skipped' as const, reason: 'offline' as const, details: {} }
  )

describe('diagnose: one case per rule', () => {
  it('offline: no interface / no address → Wi-Fi networks', () => {
    expect(diagnose(offline(ok()))).toEqual({
      rule: 'offline',
      params: {},
      nextStep: { kind: 'openTool', toolId: 'com.nuxy.quick-settings', query: '@wifi' },
    })
  })

  it('captive portal → opens the portal page', () => {
    const r = patch(ok(), 'captive', {
      status: 'fail',
      details: { status: 302, location: 'http://login.example.net/portal' },
    })
    expect(diagnose(r)).toEqual({
      rule: 'captive',
      params: {},
      nextStep: { kind: 'openPortal', url: 'http://login.example.net/portal' },
    })
  })

  it('captive portal without a usable Location → the probe URL', () => {
    const r = patch(ok(), 'captive', {
      status: 'fail',
      details: { status: 200, location: 'javascript:alert(1)' },
    })
    expect(diagnose(r).nextStep).toEqual({ kind: 'openPortal', url: 'http://cp.cloudflare.com/' })
  })

  it('clock: not synchronised and HTTPS fails with a certificate error', () => {
    let r = patch(ok(), 'clock', { status: 'warn', details: { synced: false } })
    r = patch(r, 'https', { status: 'fail', details: { error: 'tls' } })
    expect(diagnose(r)).toEqual({
      rule: 'clock',
      params: {},
      nextStep: { kind: 'copyCommand', command: 'timedatectl set-ntp true' },
    })
  })

  it('a wrong clock alone is not the verdict', () => {
    const r = patch(ok(), 'clock', { status: 'warn', details: { synced: false } })
    expect(diagnose(r).rule).toBe('healthy')
  })

  it('weak Wi-Fi signal', () => {
    const r = patch(onWifi(ok(), { signal: 28 }), 'link', { status: 'fail' })
    expect(diagnose(r)).toEqual({ rule: 'weakWifi', params: { signal: 28 } })
  })

  it('router dropping packets', () => {
    const r = patch(ok(), 'gateway', { status: 'fail', details: { lossPct: 6 } })
    expect(diagnose(r)).toEqual({ rule: 'gatewayLoss', params: { loss: 6 } })
  })

  it('crowded 2.4 GHz channel with jitter to the router', () => {
    let r = onWifi(ok(), { channel: 6, freqMhz: 2437, band: '2.4', neighbours: 9 })
    r = patch(r, 'gateway', { status: 'warn', details: { jitterMs: 35 } })
    expect(diagnose(r)).toEqual({ rule: 'crowdedWifi', params: { channel: 6, neighbours: 9 } })
  })

  it('router fine, the connection beyond it is not', () => {
    const r = patch(ok(), 'internet', { status: 'fail', details: { lossPct: 8, medianMs: 30 } })
    expect(diagnose(r)).toEqual({ rule: 'beyondRouter', params: { loss: 8, ms: 30 } })
  })

  it('system DNS fails, public DNS works', () => {
    const r = patch(ok(), 'dnsSystem', {
      status: 'fail',
      details: { failures: 5, medianMs: null },
    })
    expect(diagnose(r)).toEqual({ rule: 'dnsDown', params: {} })
  })

  it('one failed lookup out of five is not "DNS down"', () => {
    const r = patch(ok(), 'dnsSystem', { status: 'fail', details: { failures: 1, medianMs: 194 } })
    expect(diagnose(patch(r, 'dnsPublic', { details: { medianMs: 6 } }))).toEqual({
      rule: 'dnsSlow',
      params: { system: 194, public: 6 },
    })
  })

  it('system DNS 3× slower than public DNS', () => {
    const r = patch(ok(), 'dnsSystem', { status: 'fail', details: { medianMs: 420 } })
    expect(diagnose(r)).toEqual({ rule: 'dnsSlow', params: { system: 420, public: 12 } })
  })

  it('slow system DNS without dig to compare', () => {
    let r = patch(ok(), 'dnsSystem', { status: 'fail', details: { medianMs: 420 } })
    r = patch(r, 'dnsPublic', { status: 'skipped', reason: 'missing', details: { medianMs: null } })
    expect(diagnose(r)).toEqual({ rule: 'dnsSlow', params: { system: 420 } })
  })

  it('slightly slow DNS that is still within "pass" is not blamed', () => {
    const r = patch(ok(), 'dnsSystem', { details: { medianMs: 50 } })
    expect(diagnose(patch(r, 'dnsPublic', { details: { medianMs: 5 } })).rule).toBe('healthy')
  })

  it('HTTPS fails while ping works, naming the proxy', () => {
    let r = patch(ok(), 'https', { status: 'fail', details: { error: 'tls' } })
    r = patch(r, 'vpn', { status: 'warn', details: { proxy: 'HTTPS_PROXY' } })
    expect(diagnose(r)).toEqual({ rule: 'tlsFails', params: { via: 'HTTPS_PROXY' } })
  })

  it('HTTPS fails through a VPN', () => {
    let r = patch(ok(), 'https', { status: 'fail', details: { error: 'timeout' } })
    r = patch(r, 'vpn', { status: 'warn', details: { vpn: 'wireguard', vpnDev: 'wg0' } })
    expect(diagnose(r)).toEqual({ rule: 'tlsFails', params: { via: 'wg0' } })
  })

  it('IPv6 configured but broken', () => {
    const r = patch(ok(), 'ipv6', { status: 'warn', reason: undefined, details: { address: 'x' } })
    expect(diagnose(r)).toEqual({ rule: 'ipv6Broken', params: {} })
  })

  it('MTU below 1400 → the command to lower it on the VPN interface', () => {
    let r = patch(ok(), 'mtu', { status: 'fail', details: { payload: 1252, mtu: 1280 } })
    r = patch(r, 'vpn', { status: 'warn', details: { vpn: 'wireguard', vpnDev: 'wg0' } })
    expect(diagnose(r)).toEqual({
      rule: 'mtuLow',
      params: { mtu: 1280 },
      nextStep: { kind: 'copyCommand', command: 'sudo ip link set dev wg0 mtu 1280' },
    })
  })

  it('a failure no rule explains names the check', () => {
    const r = patch(ok(), 'dnsPublic', { status: 'fail', details: { failures: 5 } })
    expect(diagnose(r)).toEqual({ rule: 'someFailed', params: { check: 'dnsPublic' } })
  })

  it('all pass → healthy, with Speed Test as the next step', () => {
    expect(diagnose(ok())).toEqual({
      rule: 'healthy',
      params: {},
      nextStep: { kind: 'openTool', toolId: 'com.nuxy.speed-test', query: '' },
    })
  })

  it('warnings alone (MTU 1492 on PPPoE, no IPv6) are healthy', () => {
    const r = patch(ok(), 'mtu', { status: 'warn', details: { payload: 1464, mtu: 1492 } })
    expect(diagnose(r).rule).toBe('healthy')
  })
})

describe('diagnose: ordering', () => {
  it('captive portal beats weak Wi-Fi', () => {
    let r = patch(onWifi(ok(), { signal: 20 }), 'link', { status: 'fail' })
    r = patch(r, 'captive', { status: 'fail', details: { status: 302, location: null } })
    expect(diagnose(r).rule).toBe('captive')
  })

  it('offline beats everything', () => {
    const r = patch(offline(ok()), 'clock', { status: 'warn', details: { synced: false } })
    expect(diagnose(r).rule).toBe('offline')
  })

  it('router loss beats a bad internet', () => {
    let r = patch(ok(), 'gateway', { status: 'fail', details: { lossPct: 10 } })
    r = patch(r, 'internet', { status: 'fail', details: { lossPct: 12 } })
    expect(diagnose(r).rule).toBe('gatewayLoss')
  })

  it('a router that ignores ping is not a fault', () => {
    const r = patch(ok(), 'gateway', {
      status: 'pass',
      reason: 'ignoresPing',
      details: { lossPct: 100, received: 0, medianMs: null },
    })
    expect(diagnose(r).rule).toBe('healthy')
  })

  it('DNS down beats the TLS failure it causes', () => {
    let r = patch(ok(), 'dnsSystem', { status: 'fail', details: { failures: 5 } })
    r = patch(r, 'https', { status: 'fail', details: { error: 'dns' } })
    expect(diagnose(r).rule).toBe('dnsDown')
  })
})
