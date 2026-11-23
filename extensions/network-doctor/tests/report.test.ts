import { describe, it, expect } from 'vitest'
import { buildReport, maskAddresses } from '../utils/report.ts'
import { readFileSync } from 'node:fs'

const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')

const IPV4 = /\b(?:\d{1,3}\.){3}\d{1,3}\b/
const MAC = /\b(?:[0-9a-f]{2}:){5}[0-9a-f]{2}\b/i
const IPV6 = /[0-9a-f]{1,4}::|::[0-9a-f]{1,4}|(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}/i

describe('maskAddresses', () => {
  it('masks IPv4 addresses, with or without a port', () => {
    expect(maskAddresses('Gateway 192.0.2.1 · DNS 1.1.1.1#53, 127.0.0.1:5300')).toBe(
      'Gateway A.B.C.D · DNS A.B.C.D#53, A.B.C.D:5300'
    )
  })

  it('masks IPv6 addresses in every notation', () => {
    expect(maskAddresses('2001:db8:4:1::153 and [::1]:5300')).toBe(
      'xxxx::xxxx and [xxxx::xxxx]:5300'
    )
    expect(maskAddresses('fe80::5e:ff:fe00:5302')).toBe('xxxx::xxxx')
    expect(maskAddresses('2001:0db8:0000:0000:0000:0000:0000:0001')).toBe('xxxx::xxxx')
  })

  it('masks MAC addresses', () => {
    expect(maskAddresses('MAC 02:00:5e:00:53:01')).toBe('MAC xx:xx:xx:xx:xx:xx')
    expect(maskAddresses('MAC 02-00-5E-00-53-01')).toBe('MAC xx:xx:xx:xx:xx:xx')
  })

  it('masks the given secrets (SSIDs)', () => {
    expect(maskAddresses('Wi-Fi Home:Net 5G · 72 %', ['Home:Net 5G'])).toBe('Wi-Fi *** · 72 %')
  })

  it('keeps times, versions and measurements', () => {
    const text = 'At 01:27:34 (12:05) · v0.1.0 · 8.2 ms · 20/20 · 0 % loss · MTU 1492'
    expect(maskAddresses(text)).toBe(text)
  })

  it('leaves nothing of recorded command output', () => {
    for (const name of ['ip-addr-wifi.json', 'ip-route-get-ethernet.json', 'resolvectl.txt']) {
      const masked = maskAddresses(fixture(name))
      expect(masked).not.toMatch(IPV4)
      expect(masked).not.toMatch(MAC)
      expect(masked).not.toMatch(IPV6)
    }
  })
})

describe('buildReport', () => {
  const lines = [
    'Network Doctor · 24 Nov 2026 01:27',
    'Interface: eno1 · 192.0.2.152 · 2001:db8:4:1::153 · 02:00:5e:00:53:01',
    'Wi-Fi: Home:Net 5G · 72 %',
    'Gateway: 192.0.2.1 · 0.4 ms · 0 % loss',
  ]

  it('masks by default: no IPv4, IPv6, MAC or SSID survives', () => {
    const text = buildReport(lines, { mask: true, secrets: ['Home:Net 5G'] })
    expect(text).not.toMatch(IPV4)
    expect(text).not.toMatch(IPV6)
    expect(text).not.toMatch(MAC)
    expect(text).not.toContain('Home:Net')
    expect(text.split('\n')).toHaveLength(4)
    expect(text).toContain('0.4 ms')
  })

  it('keeps everything when asked to (for your own admin)', () => {
    expect(buildReport(lines, { mask: false, secrets: ['Home:Net 5G'] })).toBe(lines.join('\n'))
  })
})
