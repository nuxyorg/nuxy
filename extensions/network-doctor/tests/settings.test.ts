import { describe, it, expect } from 'vitest'
import { DEFAULT_SETTINGS, normalizeSettings } from '../utils/settings.ts'
import schema from '../settings.json'

describe('normalizeSettings', () => {
  it('uses the defaults for unset values', () => {
    expect(normalizeSettings({})).toEqual({
      pingTarget: '1.1.1.1',
      dnsDomains: ['cloudflare.com', 'wikipedia.org'],
      keepHistory: true,
      maskAddresses: true,
    })
    expect(DEFAULT_SETTINGS.pingTarget).toBe('1.1.1.1')
  })

  it('accepts an IPv4, IPv6 or host name target', () => {
    expect(normalizeSettings({ pingTarget: ' 9.9.9.9 ' }).pingTarget).toBe('9.9.9.9')
    expect(normalizeSettings({ pingTarget: '2606:4700:4700::1111' }).pingTarget).toBe(
      '2606:4700:4700::1111'
    )
    expect(normalizeSettings({ pingTarget: 'dns.quad9.net' }).pingTarget).toBe('dns.quad9.net')
  })

  it('rejects a target that could be read as a command option or holds odd characters', () => {
    for (const bad of ['-f', '--flood', '1.1.1.1 -i 0', '$(reboot)', '', 42]) {
      expect(normalizeSettings({ pingTarget: bad }).pingTarget).toBe('1.1.1.1')
    }
  })

  it('reads the DNS domains from a comma list and drops invalid ones', () => {
    expect(
      normalizeSettings({ dnsDomains: 'Example.org, -bad, wikipedia.org,,x' }).dnsDomains
    ).toEqual(['example.org', 'wikipedia.org'])
    expect(normalizeSettings({ dnsDomains: ' , ' }).dnsDomains).toEqual([
      'cloudflare.com',
      'wikipedia.org',
    ])
  })

  it('reads the toggles', () => {
    expect(normalizeSettings({ keepHistory: false, maskAddresses: false })).toMatchObject({
      keepHistory: false,
      maskAddresses: false,
    })
  })

  it('matches the defaults in settings.json', () => {
    const defaults = Object.fromEntries(schema.fields.map((f) => [f.key, f.default]))
    expect(normalizeSettings(defaults)).toEqual(DEFAULT_SETTINGS)
  })
})
