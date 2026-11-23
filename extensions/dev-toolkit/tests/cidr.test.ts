import { describe, it, expect } from 'vitest'
import { cidrKind, parseIp } from '../utils/kinds/cidr.ts'
import { find, ids, value } from './helpers.ts'

describe('parseIp', () => {
  it('parses IPv4 and IPv6 (with :: and embedded IPv4)', () => {
    expect(parseIp('10.0.0.1')).toEqual({ version: 4, value: 0x0a000001n })
    expect(parseIp('::1')).toEqual({ version: 6, value: 1n })
    expect(parseIp('2001:db8::')?.value).toBe(0x20010db8n << 96n)
    expect(parseIp('::ffff:192.0.2.1')?.value).toBe(0xffffc0000201n)
    expect(parseIp('256.0.0.1')).toBeNull()
    expect(parseIp('01.2.3.4')).toBeNull()
    expect(parseIp('1::2::3')).toBeNull()
    expect(parseIp('12345::')).toBeNull()
  })
})

describe('cidr kind', () => {
  it('scores CIDR 0.95 and plain addresses 0.85', () => {
    expect(cidrKind.detect('10.20.0.0/22')).toBe(0.95)
    expect(cidrKind.detect('2001:db8::/48')).toBe(0.95)
    expect(cidrKind.detect('8.8.8.8')).toBe(0.85)
    expect(cidrKind.detect('fe80::1')).toBe(0.85)
    expect(cidrKind.detect('10.0.0.0/33')).toBe(0)
    expect(cidrKind.detect('1.2.3')).toBe(0)
    expect(cidrKind.detect('12:30')).toBe(0)
  })

  it('computes an IPv4 network', async () => {
    const input = '10.20.1.5/22'
    expect(ids(cidrKind, input)).toEqual([
      'range',
      'network',
      'broadcast',
      'first',
      'last',
      'hosts',
      'mask',
      'wildcard',
      'type',
    ])
    expect(find(cidrKind, input, 'range').inline).toBe(true)
    expect(await value(cidrKind, input, 'range')).toBe('10.20.0.0 – 10.20.3.255 · 1022 hosts')
    expect(await value(cidrKind, input, 'network')).toBe('10.20.0.0/22')
    expect(await value(cidrKind, input, 'broadcast')).toBe('10.20.3.255')
    expect(await value(cidrKind, input, 'first')).toBe('10.20.0.1')
    expect(await value(cidrKind, input, 'last')).toBe('10.20.3.254')
    expect(await value(cidrKind, input, 'hosts')).toBe('1022')
    expect(await value(cidrKind, input, 'mask')).toBe('255.255.252.0')
    expect(await value(cidrKind, input, 'wildcard')).toBe('0.0.3.255')
    expect(await value(cidrKind, input, 'type')).toBe('Private')
  })

  it('a /32 is a single host and a /31 has two', async () => {
    expect(await value(cidrKind, '192.168.1.10/32', 'range')).toBe(
      '192.168.1.10 – 192.168.1.10 · 1 host'
    )
    expect(await value(cidrKind, '192.168.1.10/32', 'first')).toBe('192.168.1.10')
    expect(await value(cidrKind, '10.0.0.0/31', 'hosts')).toBe('2')
  })

  it('computes an IPv6 network', async () => {
    const input = '2001:db8:abcd::/48'
    expect(await value(cidrKind, input, 'network')).toBe('2001:db8:abcd::/48')
    expect(await value(cidrKind, input, 'last')).toBe('2001:db8:abcd:ffff:ffff:ffff:ffff:ffff')
    expect(await value(cidrKind, input, 'hosts')).toBe('1208925819614629174706176')
    expect(await value(cidrKind, input, 'type')).toBe('Documentation')
    expect(await value(cidrKind, input, 'range')).toBe(
      '2001:db8:abcd:: – 2001:db8:abcd:ffff:ffff:ffff:ffff:ffff · 2^80 hosts'
    )
    expect(ids(cidrKind, input)).not.toContain('broadcast')
  })

  it('classifies addresses', async () => {
    const type = (ip: string) => value(cidrKind, ip, 'type')
    expect(await type('8.8.8.8')).toBe('Public')
    expect(await type('127.0.0.1')).toBe('Loopback')
    expect(await type('169.254.1.1')).toBe('Link-local')
    expect(await type('100.64.0.1')).toBe('Carrier-grade NAT (shared)')
    expect(await type('224.0.0.1')).toBe('Multicast')
    expect(await type('192.0.2.1')).toBe('Documentation')
    expect(await type('::1')).toBe('Loopback')
    expect(await type('fd00::1')).toBe('Unique local (private)')
    expect(await type('fe80::1')).toBe('Link-local')
    expect(await type('2606:4700::1111')).toBe('Public')
  })

  it('plain addresses show their forms', async () => {
    expect(ids(cidrKind, '8.8.8.8')).toEqual(['type', 'integer', 'binary', 'reverse'])
    expect(await value(cidrKind, '8.8.8.8', 'integer')).toBe('134744072')
    expect(await value(cidrKind, '8.8.8.8', 'reverse')).toBe('8.8.8.8.in-addr.arpa')
    expect(await value(cidrKind, '2001:db8::1', 'expanded')).toBe(
      '2001:0db8:0000:0000:0000:0000:0000:0001'
    )
    expect(await value(cidrKind, '2001:0db8:0:0:0:0:0:1', 'compressed')).toBe('2001:db8::1')
  })

  it('says whether a second address shares the subnet', async () => {
    expect(await value(cidrKind, '10.20.0.0/22 10.20.3.7', 'contains')).toBe(
      'Yes: 10.20.3.7 is inside 10.20.0.0/22'
    )
    expect(await value(cidrKind, '10.20.0.0/22 10.20.4.1', 'contains')).toBe(
      'No: 10.20.4.1 is outside 10.20.0.0/22'
    )
    expect(find(cidrKind, '10.20.0.0/22 10.20.4.1', 'contains').label).toBe('Contains 10.20.4.1')
  })
})
