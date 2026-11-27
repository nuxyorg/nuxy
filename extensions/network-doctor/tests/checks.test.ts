import { describe, it, expect, vi } from 'vitest'
import { runChecks } from '../utils/runner.ts'
import { CHECKS, classifyFetchError } from '../utils/checks.ts'
import type { ExecResult } from '../../shared/shell-exec.ts'
import type { CheckId, CheckResult } from '../types.ts'
import { readFileSync } from 'node:fs'

const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')

type Reply = Partial<ExecResult>
type Handler = (args: string[]) => Reply | undefined

const SETTINGS = {
  pingTarget: '1.1.1.1',
  dnsDomains: ['cloudflare.com', 'wikipedia.org'],
  keepHistory: true,
  maskAddresses: true,
}

/** The recorded Ethernet machine: PPPoE upstream (path MTU 1492), no proxy, no IPv6. */
function ethernetMachine(): Record<string, Handler> {
  return {
    ip: (a) => {
      const line = a.join(' ')
      if (line === '-j route show default') return { output: fixture('ip-route-ethernet.json') }
      if (line === '-j addr show dev eno1') return { output: fixture('ip-addr-ethernet.json') }
      if (line === '-j route get 1.1.1.1') return { output: fixture('ip-route-get-ethernet.json') }
    },
    cat: (a) => {
      if (a[0] === '/sys/class/net/eno1/speed') return { output: '1000\nfull\n' }
    },
    timedatectl: () => ({ output: fixture('timedatectl.txt') }),
    sh: () => ({ output: 'PATH\nHOME\nLANG\n' }),
    ping: (a) => {
      const host = a.at(-1)
      if (a.includes('-M')) {
        const size = Number(a[a.indexOf('-s') + 1])
        if (size > 1464) return { output: fixture('mtu-frag-needed.txt'), code: 1 }
        return { output: fixture('mtu-ok.txt') }
      }
      if (host === '192.0.2.1') return { output: fixture('ping-gateway.txt') }
      if (host === '1.1.1.1') return { output: fixture('ping-internet.txt') }
    },
    timeout: (a) => (a[1] === 'getent' ? { output: '', code: 2, ms: 30 } : undefined),
    resolvectl: () => ({ output: fixture('resolvectl.txt') }),
    dig: () => ({ output: fixture('dig-nxdomain.txt'), ms: 0 }),
  }
}

function setup(machine: Record<string, Handler>, fetchImpl?: typeof fetch) {
  let clock = 0
  const calls: string[] = []
  const exec = vi.fn(async (cmd: string, args: string[]): Promise<ExecResult> => {
    calls.push([cmd, ...args].join(' '))
    const handler = machine[cmd]
    if (!handler) {
      return { code: 127, output: `sh: ${cmd}: not found`, missing: true, timedOut: false, ms: 1 }
    }
    const r = handler(args)
    if (!r) throw new Error(`unexpected command: ${cmd} ${args.join(' ')}`)
    clock += r.ms ?? 1
    return { code: 0, output: '', missing: false, timedOut: false, ...r, ms: r.ms ?? 1 }
  })
  const fetchFn =
    fetchImpl ??
    (vi.fn(async (url: string | URL) => {
      clock += 50
      if (String(url) === 'http://cp.cloudflare.com/') return new Response(null, { status: 204 })
      return new Response('fl=1\n', { status: 200 })
    }) as unknown as typeof fetch)
  const run = () =>
    runChecks({
      exec,
      fetch: fetchFn,
      signal: new AbortController().signal,
      settings: SETTINGS,
      random: () => 'abcd1234',
      now: () => clock,
    })
  return { run, calls, exec }
}

const byId = (results: CheckResult[], id: CheckId) => results.find((r) => r.id === id)!

describe('the check table', () => {
  it('has the twelve checks of the README, in five stages', () => {
    expect(CHECKS.map((c) => c.id).sort()).toEqual(
      [
        'interface',
        'link',
        'clock',
        'vpn',
        'gateway',
        'dnsSystem',
        'dnsPublic',
        'internet',
        'https',
        'captive',
        'ipv6',
        'mtu',
      ].sort()
    )
  })
})

describe('checks on the recorded Ethernet machine', () => {
  it('passes everything, with the PPPoE MTU as a warning', async () => {
    const results = await setup(ethernetMachine()).run()
    expect(Object.fromEntries(results.map((r) => [r.id, r.status]))).toEqual({
      interface: 'pass',
      link: 'pass',
      clock: 'pass',
      vpn: 'pass',
      gateway: 'pass',
      dnsSystem: 'pass',
      dnsPublic: 'pass',
      internet: 'pass',
      https: 'pass',
      captive: 'pass',
      ipv6: 'skipped',
      mtu: 'warn',
    })
  })

  it('records the values each row shows', async () => {
    const results = await setup(ethernetMachine()).run()
    expect(byId(results, 'interface').details).toMatchObject({
      dev: 'eno1',
      kind: 'ethernet',
      gateway: '192.0.2.1',
      ipv4: '192.0.2.152',
      ipv6: null,
      mac: '02:00:5e:00:53:01',
      routes: 1,
    })
    expect(byId(results, 'link').details).toMatchObject({ speedMbps: 1000, duplex: 'full' })
    expect(byId(results, 'gateway').details).toMatchObject({ lossPct: 0, sent: 20 })
    expect(byId(results, 'gateway').details.medianMs).toBeLessThan(1)
    expect(byId(results, 'internet').details.medianMs).toBeCloseTo(8.2, 0)
    expect(byId(results, 'dnsSystem').details).toMatchObject({
      lookups: 5,
      failures: 0,
      medianMs: 30,
      servers: '1.1.1.1, 1.1.0.0',
    })
    expect(byId(results, 'dnsPublic').details).toMatchObject({ server: '1.1.1.1', medianMs: 44 })
    expect(byId(results, 'captive').details).toMatchObject({ status: 204 })
    expect(byId(results, 'ipv6').reason).toBe('noIpv6')
    expect(byId(results, 'mtu').details).toEqual({ payload: 1464, mtu: 1492, probes: 9 })
  })

  it('times commands with their own limits: ping -W 1, dig +time=2, timeout 3 getent', async () => {
    const { run, calls } = setup(ethernetMachine())
    await run()
    expect(calls).toContain('ping -n -c 20 -i 0.2 -W 1 192.0.2.1')
    expect(calls).toContain('ping -n -c 20 -i 0.2 -W 1 1.1.1.1')
    expect(calls).toContain('ping -n -M do -s 1472 -c 1 -W 1 1.1.1.1')
    expect(calls).toContain('timeout 3 getent ahosts nd-abcd1234.cloudflare.com')
    expect(calls).toContain('timeout 3 getent ahosts nd-abcd1234.wikipedia.org')
    expect(calls.filter((c) => c.startsWith('timeout 3 getent'))).toHaveLength(5)
    expect(calls).toContain(
      'dig +tries=1 +time=2 +noall +comments +stats @1.1.1.1 nd-abcd1234.cloudflare.com A'
    )
  })
})

describe('checks: other machines', () => {
  it('offline: no default route fails the interface and skips what lies beyond', async () => {
    const m = ethernetMachine()
    m.ip = (a) =>
      a.join(' ') === '-j route show default'
        ? { output: fixture('ip-route-none.json') }
        : { output: 'RTNETLINK answers: Network is unreachable', code: 2 }
    const results = await setup(m).run()
    expect(byId(results, 'interface').status).toBe('fail')
    for (const id of ['link', 'gateway', 'dnsSystem', 'internet', 'https', 'mtu'] as const) {
      expect(byId(results, id)).toMatchObject({ status: 'skipped', reason: 'offline' })
    }
    expect(byId(results, 'clock').status).toBe('pass')
  })

  it('an interface without carrier or address fails', async () => {
    const m = ethernetMachine()
    const ip = m.ip
    m.ip = (a) =>
      a.join(' ') === '-j addr show dev eno1' ? { output: fixture('ip-addr-down.json') } : ip(a)
    const results = await setup(m).run()
    expect(byId(results, 'interface').status).toBe('fail')
  })

  it('two default routes with the same metric warn', async () => {
    const m = ethernetMachine()
    const ip = m.ip
    m.ip = (a) =>
      a.join(' ') === '-j route show default' ? { output: fixture('ip-route-two.json') } : ip(a)
    const results = await setup(m).run()
    expect(byId(results, 'interface')).toMatchObject({ status: 'warn', details: { routes: 2 } })
  })

  it('Wi-Fi: reads signal and channel neighbours from nmcli', async () => {
    const m = ethernetMachine()
    m.ip = (a) => {
      const line = a.join(' ')
      if (line === '-j route show default') return { output: fixture('ip-route-wifi.json') }
      if (line === '-j addr show dev wlan0') return { output: fixture('ip-addr-wifi.json') }
      if (line === '-j route get 1.1.1.1') return { output: '[{"dst":"1.1.1.1","dev":"wlan0"}]' }
    }
    m.nmcli = () => ({ output: fixture('nmcli-wifi.txt') })
    const results = await setup(m).run()
    expect(byId(results, 'link')).toMatchObject({
      status: 'warn',
      details: {
        kind: 'wifi',
        ssid: 'Home:Net 5G',
        signal: 72,
        channel: 6,
        band: '2.4',
        neighbours: 5,
      },
    })
    expect(byId(results, 'interface').details.ipv6).toBe('2001:db8:4:1::153')
    expect(byId(results, 'ipv6').status).toBe('pass')
  })

  it('Wi-Fi without nmcli falls back to /proc/net/wireless', async () => {
    const m = ethernetMachine()
    m.ip = (a) => {
      const line = a.join(' ')
      if (line === '-j route show default') return { output: fixture('ip-route-wifi.json') }
      if (line === '-j addr show dev wlan0') return { output: fixture('ip-addr-wifi.json') }
      return { output: '[{"dst":"1.1.1.1","dev":"wlan0"}]' }
    }
    m.cat = (a) =>
      a[0] === '/proc/net/wireless' ? { output: fixture('proc-net-wireless.txt') } : undefined
    const results = await setup(m).run()
    expect(byId(results, 'link')).toMatchObject({ status: 'pass', details: { signal: 70 } })
  })

  it('a missing dig skips the public resolver, naming dig', async () => {
    const m = ethernetMachine()
    delete m.dig
    const results = await setup(m).run()
    expect(byId(results, 'dnsPublic')).toEqual({
      id: 'dnsPublic',
      status: 'skipped',
      reason: 'missing',
      details: { missing: 'dig' },
    })
  })

  it('getent timing out is a DNS failure', async () => {
    const m = ethernetMachine()
    m.timeout = () => ({ output: '', code: 124, ms: 3000 })
    const results = await setup(m).run()
    expect(byId(results, 'dnsSystem')).toMatchObject({
      status: 'fail',
      details: { failures: 5, medianMs: null },
    })
  })

  it('slow lookups fail the system resolver', async () => {
    const m = ethernetMachine()
    m.timeout = () => ({ output: '', code: 2, ms: 400 })
    const results = await setup(m).run()
    expect(byId(results, 'dnsSystem')).toMatchObject({ status: 'fail', details: { failures: 0 } })
  })

  it('a WireGuard route is shown as context', async () => {
    const m = ethernetMachine()
    const ip = m.ip
    m.ip = (a) =>
      a.join(' ') === '-j route get 1.1.1.1'
        ? { output: fixture('ip-route-get-wireguard.json') }
        : ip(a)
    m.sh = () => ({ output: 'HTTPS_PROXY\nPATH\n' })
    const results = await setup(m).run()
    expect(byId(results, 'vpn')).toMatchObject({
      status: 'warn',
      details: { vpn: 'wireguard', vpnDev: 'wg0', proxy: 'HTTPS_PROXY' },
    })
  })

  it('a gateway that drops packets fails', async () => {
    const m = ethernetMachine()
    const ping = m.ping
    m.ping = (a) =>
      a.at(-1) === '192.0.2.1' ? { output: fixture('ping-partial-loss.txt') } : ping(a)
    const results = await setup(m).run()
    expect(byId(results, 'gateway')).toMatchObject({ status: 'fail', details: { lossPct: 15 } })
  })

  it('a router that ignores ping passes when the internet works', async () => {
    const m = ethernetMachine()
    const ping = m.ping
    m.ping = (a) =>
      a.at(-1) === '192.0.2.1' ? { output: fixture('ping-all-lost.txt'), code: 1 } : ping(a)
    const results = await setup(m).run()
    expect(byId(results, 'gateway')).toMatchObject({ status: 'pass', reason: 'ignoresPing' })
  })

  it('"Network is unreachable" fails the internet check and skips the MTU search', async () => {
    const m = ethernetMachine()
    const ping = m.ping
    m.ping = (a) =>
      a.at(-1) === '1.1.1.1' ? { output: fixture('ping-unreachable.txt'), code: 2 } : ping(a)
    const results = await setup(m).run()
    expect(byId(results, 'internet').status).toBe('fail')
    expect(byId(results, 'mtu')).toMatchObject({ status: 'skipped', reason: 'internetDown' })
  })

  it('finds the MTU from common sizes probed in parallel', async () => {
    const m = ethernetMachine()
    const ping = m.ping
    m.ping = (a) => {
      if (!a.includes('-M')) return ping(a)
      const size = Number(a[a.indexOf('-s') + 1])
      return size > 1392
        ? { output: fixture('ping-all-lost.txt'), code: 1 }
        : { output: fixture('mtu-ok.txt') }
    }
    const { run, calls } = setup(m)
    const results = await run()
    expect(byId(results, 'mtu')).toMatchObject({
      status: 'fail',
      details: { payload: 1392, mtu: 1420 },
    })
    expect(calls.filter((c) => c.includes('-M do'))).toHaveLength(9)
  })

  it('verifies an MTU a router reports between the common sizes', async () => {
    const m = ethernetMachine()
    const ping = m.ping
    m.ping = (a) => {
      if (!a.includes('-M')) return ping(a)
      const size = Number(a[a.indexOf('-s') + 1])
      if (size > 1440) {
        return { output: fixture('mtu-frag-needed.txt').replace('1492', '1468'), code: 1 }
      }
      return { output: fixture('mtu-ok.txt') }
    }
    const results = await setup(m).run()
    expect(byId(results, 'mtu').details).toEqual({ payload: 1440, mtu: 1468, probes: 10 })
  })

  it('no probe getting through leaves the MTU unknown, not failed', async () => {
    const m = ethernetMachine()
    const ping = m.ping
    m.ping = (a) => (a.includes('-M') ? { output: fixture('ping-all-lost.txt'), code: 1 } : ping(a))
    const results = await setup(m).run()
    expect(byId(results, 'mtu')).toMatchObject({
      status: 'warn',
      reason: 'unreachable',
      details: { payload: null },
    })
  })

  it('a captive portal answers with a redirect', async () => {
    const fetchFn = vi.fn(async (url: string | URL) =>
      String(url) === 'http://cp.cloudflare.com/'
        ? new Response(null, { status: 302, headers: { location: 'http://login.example.net/' } })
        : new Response('ok')
    ) as unknown as typeof fetch
    const results = await setup(ethernetMachine(), fetchFn).run()
    expect(byId(results, 'captive')).toMatchObject({
      status: 'fail',
      details: { status: 302, location: 'http://login.example.net/' },
    })
  })

  it('a certificate error fails HTTPS with the TLS cause', async () => {
    const fetchFn = vi.fn(async (url: string | URL) => {
      if (String(url).startsWith('https://')) {
        throw new TypeError('fetch failed', {
          cause: Object.assign(new Error('certificate has expired'), { code: 'CERT_HAS_EXPIRED' }),
        })
      }
      return new Response(null, { status: 204 })
    }) as unknown as typeof fetch
    const results = await setup(ethernetMachine(), fetchFn).run()
    expect(byId(results, 'https')).toMatchObject({
      status: 'fail',
      details: { error: 'tls', errorCode: 'CERT_HAS_EXPIRED' },
    })
  })

  it('a missing timedatectl skips the clock', async () => {
    const m = ethernetMachine()
    delete m.timedatectl
    const results = await setup(m).run()
    expect(byId(results, 'clock')).toMatchObject({
      status: 'skipped',
      reason: 'missing',
      details: { missing: 'timedatectl' },
    })
  })
})

describe('classifyFetchError', () => {
  const wrap = (code: string) =>
    new TypeError('fetch failed', { cause: Object.assign(new Error(code), { code }) })
  it('names the cause', () => {
    expect(classifyFetchError(wrap('UNABLE_TO_VERIFY_LEAF_SIGNATURE')).error).toBe('tls')
    expect(classifyFetchError(wrap('ERR_TLS_CERT_ALTNAME_INVALID')).error).toBe('tls')
    expect(classifyFetchError(wrap('ENOTFOUND')).error).toBe('dns')
    expect(classifyFetchError(wrap('EAI_AGAIN')).error).toBe('dns')
    expect(classifyFetchError(new DOMException('t', 'TimeoutError')).error).toBe('timeout')
    expect(classifyFetchError(wrap('ECONNREFUSED'))).toEqual({
      error: 'other',
      errorCode: 'ECONNREFUSED',
    })
  })
})
