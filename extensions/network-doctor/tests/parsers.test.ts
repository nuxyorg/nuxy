/**
 * Command outputs in `fixtures/` were recorded on a real machine (Arch-based, GNOME, Wayland,
 * iputils 20250605, DiG 9.20), with every address replaced by a documentation one (RFC 5737 /
 * 3849 / 7042). Wi-Fi, WireGuard-default, two-route, no-route and partial-loss outputs were
 * written by hand in the same format, as that machine has no Wi-Fi link.
 */
import { describe, it, expect } from 'vitest'
import {
  interfaceKind,
  isVirtualInterface,
  parseAddr,
  parseDefaultRoutes,
  parseRouteGet,
  pickDefaultRoute,
  vpnKind,
} from '../utils/parse-ip.ts'
import { parsePing } from '../utils/parse-ping.ts'
import { currentWifi, parseProcWireless, parseWifiList, splitTerse } from '../utils/parse-nmcli.ts'
import { parseDig } from '../utils/parse-dig.ts'
import {
  parseProxyVars,
  parseResolvConf,
  parseResolvectl,
  parseTimedatectl,
} from '../utils/parse-system.ts'
import { readFileSync } from 'node:fs'

const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')

describe('parse-ip: default routes', () => {
  it('reads the Ethernet default route', () => {
    const routes = parseDefaultRoutes(fixture('ip-route-ethernet.json'))
    expect(routes).toEqual([{ dev: 'eno1', gateway: '192.0.2.1', metric: 100 }])
    expect(pickDefaultRoute(routes)).toEqual({ route: routes[0], tied: false })
  })

  it('reads the Wi-Fi default route', () => {
    const routes = parseDefaultRoutes(fixture('ip-route-wifi.json'))
    expect(routes[0]).toMatchObject({ dev: 'wlan0', metric: 600 })
  })

  it('has no route when there is no default route', () => {
    const routes = parseDefaultRoutes(fixture('ip-route-none.json'))
    expect(routes).toEqual([])
    expect(pickDefaultRoute(routes)).toEqual({ route: null, tied: false })
  })

  it('flags two default routes with the same metric, and ignores bridges', () => {
    const routes = parseDefaultRoutes(fixture('ip-route-two.json'))
    expect(routes.map((r) => r.dev)).toEqual(['eno1', 'wlan0'])
    expect(pickDefaultRoute(routes).tied).toBe(true)
  })

  it('prefers the lower metric: a WireGuard default route without a gateway', () => {
    const routes = parseDefaultRoutes(fixture('ip-route-wireguard.json'))
    const { route, tied } = pickDefaultRoute(routes)
    expect(route).toEqual({ dev: 'wg0', gateway: null, metric: 50 })
    expect(tied).toBe(false)
  })

  it('survives garbage', () => {
    expect(parseDefaultRoutes('')).toEqual([])
    expect(parseDefaultRoutes('Error: ipv4: FIB table does not exist.')).toEqual([])
    expect(parseDefaultRoutes('{"dst":"default"}')).toEqual([])
  })
})

describe('parse-ip: route get', () => {
  it('names the interface and gateway a target goes through', () => {
    expect(parseRouteGet(fixture('ip-route-get-ethernet.json'))).toEqual({
      dev: 'eno1',
      gateway: '192.0.2.1',
    })
    expect(parseRouteGet(fixture('ip-route-get-wireguard.json'))).toEqual({
      dev: 'wg0',
      gateway: null,
    })
    expect(parseRouteGet('RTNETLINK answers: Network is unreachable')).toBeNull()
  })
})

describe('parse-ip: addresses', () => {
  it('reads an Ethernet interface', () => {
    expect(parseAddr(fixture('ip-addr-ethernet.json'), 'eno1')).toEqual({
      dev: 'eno1',
      up: true,
      mac: '02:00:5e:00:53:01',
      mtu: 1500,
      ipv4: ['192.0.2.152'],
      ipv6Global: [],
    })
  })

  it('keeps only global IPv6 addresses', () => {
    const a = parseAddr(fixture('ip-addr-wifi.json'), 'wlan0')!
    expect(a.ipv6Global).toEqual(['2001:db8:4:1::153'])
    expect(a.ipv4).toEqual(['192.0.2.153'])
  })

  it('reads a WireGuard interface (no MAC)', () => {
    const a = parseAddr(fixture('ip-addr-wireguard.json'), 'wg0')!
    expect(a).toMatchObject({ dev: 'wg0', mac: null, mtu: 1420, ipv4: ['198.51.100.1'] })
  })

  it('reads a down interface without addresses', () => {
    expect(parseAddr(fixture('ip-addr-down.json'), 'eno1')).toMatchObject({
      up: false,
      ipv4: [],
    })
  })

  it('is null for an unknown device or garbage', () => {
    expect(parseAddr(fixture('ip-addr-ethernet.json'), 'wlan0')).toBeNull()
    expect(parseAddr('Device "x" does not exist.', 'x')).toBeNull()
  })
})

describe('parse-ip: interface names', () => {
  it('never picks container or VM bridges', () => {
    for (const dev of ['docker0', 'br-0123456789ab', 'virbr0', 'veth1915826', 'lo']) {
      expect(isVirtualInterface(dev)).toBe(true)
    }
    expect(isVirtualInterface('eno1')).toBe(false)
  })

  it('tells Wi-Fi, VPN and Ethernet apart', () => {
    expect(interfaceKind('wlan0')).toBe('wifi')
    expect(interfaceKind('wlp2s0')).toBe('wifi')
    expect(interfaceKind('wg0')).toBe('vpn')
    expect(interfaceKind('tailscale0')).toBe('vpn')
    expect(interfaceKind('eno1')).toBe('ethernet')
    expect(interfaceKind('enp8s0')).toBe('ethernet')
  })

  it('names the VPN', () => {
    expect(vpnKind('wg0')).toBe('wireguard')
    expect(vpnKind('tun0')).toBe('tun')
    expect(vpnKind('tailscale0')).toBe('tailscale')
    expect(vpnKind('proton0')).toBe('proton')
    expect(vpnKind('eno1')).toBeNull()
  })
})

describe('parse-ping', () => {
  it('reads all replies (gateway on Ethernet)', () => {
    const p = parsePing(fixture('ping-gateway.txt'))
    expect(p).toMatchObject({ sent: 20, received: 20, lossPct: 0, unreachable: false })
    expect(p.rtts).toHaveLength(20)
    expect(p.min).toBeGreaterThan(0)
    expect(p.max).toBeGreaterThanOrEqual(p.min!)
  })

  it('reads partial loss', () => {
    const p = parsePing(fixture('ping-partial-loss.txt'))
    expect(p).toMatchObject({ sent: 20, received: 17, lossPct: 15 })
    expect(p.rtts).toHaveLength(17)
  })

  it('reads 100 % loss', () => {
    const p = parsePing(fixture('ping-all-lost.txt'))
    expect(p).toMatchObject({ sent: 3, received: 0, lossPct: 100, min: null, unreachable: false })
    expect(p.rtts).toEqual([])
  })

  it('reads "Network is unreachable"', () => {
    const p = parsePing(fixture('ping-unreachable.txt'))
    expect(p.unreachable).toBe(true)
    expect(p.lossPct).toBe(100)
    expect(p.sent).toBe(0)
  })

  it('reads the MTU hint of an oversized packet', () => {
    expect(parsePing(fixture('mtu-frag-needed.txt')).mtuHint).toBe(1492)
    expect(parsePing(fixture('mtu-frag-needed.txt')).received).toBe(0)
    expect(parsePing(fixture('mtu-too-long.txt')).received).toBe(0)
    expect(parsePing(fixture('mtu-ok.txt'))).toMatchObject({ received: 1, mtuHint: null })
  })

  it('survives garbage', () => {
    expect(parsePing('')).toMatchObject({ sent: 0, received: 0, lossPct: 100, rtts: [] })
  })
})

describe('parse-nmcli', () => {
  it('splits terse fields with escaped colons and backslashes', () => {
    expect(splitTerse('*:Home\\:Net 5G:72')).toEqual(['*', 'Home:Net 5G', '72'])
    expect(splitTerse(' :Neighbour\\\\One:64')).toEqual([' ', 'Neighbour\\One', '64'])
    expect(splitTerse(' ::20')).toEqual([' ', '', '20'])
  })

  it('reads the Wi-Fi list', () => {
    const list = parseWifiList(fixture('nmcli-wifi.txt'))
    expect(list).toHaveLength(8)
    expect(list[0]).toEqual({
      inUse: true,
      ssid: 'Home:Net 5G',
      signal: 72,
      channel: 6,
      freqMhz: 2437,
      rateMbps: 270,
      security: 'WPA2',
    })
    expect(list[2].security).toBe('WPA1 WPA2')
    expect(list[5].ssid).toBe('')
  })

  it('finds the network in use and counts the neighbours on its channel', () => {
    const cur = currentWifi(parseWifiList(fixture('nmcli-wifi.txt')))!
    expect(cur.network.ssid).toBe('Home:Net 5G')
    expect(cur.neighbours).toBe(5)
  })

  it('is null without a Wi-Fi device or connection', () => {
    expect(parseWifiList(fixture('nmcli-no-wifi.txt'))).toEqual([])
    expect(currentWifi([])).toBeNull()
  })

  it('reads the signal from /proc/net/wireless as a percentage', () => {
    expect(parseProcWireless(fixture('proc-net-wireless.txt'), 'wlan0')).toBe(70)
    expect(parseProcWireless(fixture('proc-net-wireless.txt'), 'wlan1')).toBeNull()
  })
})

describe('parse-dig', () => {
  it('reads an NXDOMAIN answer', () => {
    expect(parseDig(fixture('dig-nxdomain.txt'))).toEqual({
      status: 'NXDOMAIN',
      queryMs: 44,
      timedOut: false,
    })
  })

  it('reads a NOERROR answer', () => {
    const d = parseDig(fixture('dig-nodata.txt'))
    expect(d.status).toBe('NOERROR')
    expect(d.queryMs).toBeGreaterThanOrEqual(0)
  })

  it('reads a timeout', () => {
    expect(parseDig(fixture('dig-timeout.txt'))).toEqual({
      status: null,
      queryMs: null,
      timedOut: true,
    })
  })
})

describe('parse-system', () => {
  it('reads the clock state', () => {
    expect(parseTimedatectl(fixture('timedatectl.txt'))).toEqual({ synced: true })
    expect(parseTimedatectl(fixture('timedatectl-unsynced.txt'))).toEqual({ synced: false })
    expect(parseTimedatectl('')).toEqual({ synced: null })
  })

  it('reads the DNS servers of the link, else the global ones', () => {
    const text = fixture('resolvectl.txt')
    expect(parseResolvectl(text, 'eno1')).toEqual(['1.1.1.1', '1.1.0.0'])
    expect(parseResolvectl(text, 'wlan0')).toEqual(['127.0.0.1:5300', '[::1]:5300'])
  })

  it('reads nameservers from resolv.conf', () => {
    expect(parseResolvConf('# x\nnameserver 127.0.0.53\noptions edns0\n')).toEqual(['127.0.0.53'])
  })

  it('reads which proxy variables are set (names only)', () => {
    expect(parseProxyVars('HTTPS_PROXY\nall_proxy\n')).toEqual(['HTTPS_PROXY', 'all_proxy'])
    expect(parseProxyVars('PATH\n\n')).toEqual([])
  })
})
