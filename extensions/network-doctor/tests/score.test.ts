import { describe, it, expect } from 'vitest'
import { scoreResults } from '../utils/score.ts'
import { healthyResults, onWifi, patch } from './helpers.ts'

describe('scoreResults', () => {
  it('a perfect run scores 100, Great', () => {
    expect(scoreResults(healthyResults())).toEqual({ overall: 100, grade: 'great' })
  })

  it('offline (no interface) scores 0 with the grade Offline', () => {
    const r = patch(healthyResults(), 'interface', { status: 'fail' })
    expect(scoreResults(r)).toEqual({ overall: 0, grade: 'offline' })
  })

  it('offline (nothing reaches the internet) scores 0', () => {
    let r = patch(healthyResults(), 'internet', {
      status: 'fail',
      details: { lossPct: 100, received: 0, medianMs: null, jitterMs: null },
    })
    r = patch(r, 'https', { status: 'fail', details: { error: 'timeout' } })
    expect(scoreResults(r)).toEqual({ overall: 0, grade: 'offline' })
  })

  it('bufferbloat-like jitter pulls the score down', () => {
    const r = patch(healthyResults(), 'internet', { details: { jitterMs: 40, medianMs: 60 } })
    const s = scoreResults(r)
    expect(s.overall).toBeLessThan(65)
    expect(['average', 'poor']).toContain(s.grade)
  })

  it('loss weighs more than latency', () => {
    const lossy = scoreResults(patch(healthyResults(), 'internet', { details: { lossPct: 1 } }))
    const slow = scoreResults(patch(healthyResults(), 'internet', { details: { medianMs: 70 } }))
    expect(lossy.overall).toBeLessThan(slow.overall)
  })

  it('broken IPv6 is informational and does not change the score', () => {
    const r = patch(healthyResults(), 'ipv6', {
      status: 'warn',
      reason: undefined,
      details: { address: '2001:db8::1' },
    })
    expect(scoreResults(r).overall).toBe(100)
  })

  it('a router that ignores ping is not counted as loss', () => {
    const r = patch(healthyResults(), 'gateway', {
      reason: 'ignoresPing',
      details: { lossPct: 100, received: 0, medianMs: null, jitterMs: null },
    })
    expect(scoreResults(r).overall).toBe(100)
  })

  it('failed DNS lookups and an HTTPS error score low', () => {
    const dns = (failures: number) =>
      scoreResults(
        patch(healthyResults(), 'dnsSystem', {
          status: 'fail',
          details: { failures, medianMs: failures === 5 ? null : 30 },
        })
      ).overall
    expect(dns(1)).toBeLessThan(100)
    expect(dns(1)).toBeGreaterThan(dns(3))
    expect(dns(5)).toBeLessThan(65)
    const https = patch(healthyResults(), 'https', { status: 'fail', details: { error: 'tls' } })
    expect(scoreResults(https).overall).toBeLessThan(65)
  })

  it('a low MTU and a weak Wi-Fi signal are deductions', () => {
    const mtu = patch(healthyResults(), 'mtu', { status: 'fail', details: { mtu: 1280 } })
    expect(scoreResults(mtu).overall).toBe(90)
    expect(scoreResults(onWifi(healthyResults(), { signal: 30 })).overall).toBe(85)
    expect(scoreResults(onWifi(healthyResults(), { signal: 50 })).overall).toBe(95)
  })

  it('Wi-Fi allows a slower router than Ethernet', () => {
    const r = patch(healthyResults(), 'gateway', { details: { medianMs: 12 } })
    expect(scoreResults(onWifi(r)).overall).toBe(100)
    expect(scoreResults(r).overall).toBeLessThan(100)
  })

  it('skipped checks (no dig, no IPv6) are left out', () => {
    const r = patch(healthyResults(), 'dnsPublic', { status: 'skipped', reason: 'missing' })
    expect(scoreResults(r).overall).toBe(100)
  })
})
