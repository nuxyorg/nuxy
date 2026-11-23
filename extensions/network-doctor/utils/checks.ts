import { jitter, median } from '../../shared/measure.ts'
import type {
  CheckId,
  CheckReason,
  CheckStatus,
  DetailValue,
  DoctorSettings,
  InterfaceKind,
  Stage,
} from '../types.ts'
import type { Exec, ExecResult } from './exec.ts'
import {
  interfaceKind,
  parseAddr,
  parseDefaultRoutes,
  parseRouteGet,
  pickDefaultRoute,
  vpnKind,
} from './parse-ip.ts'
import { parsePing, type PingStats } from './parse-ping.ts'
import { currentWifi, parseProcWireless, parseWifiList } from './parse-nmcli.ts'
import { parseDig } from './parse-dig.ts'
import {
  parseProxyVars,
  parseResolvConf,
  parseResolvectl,
  parseTimedatectl,
} from './parse-system.ts'
import type { Results } from './results.ts'
import { LIMITS } from './thresholds.ts'
import { CAPTIVE_URL } from './diagnose.ts'

/** A required program is not installed: the check is skipped and names it. */
export class MissingCommandError extends Error {
  readonly command: string
  constructor(command: string) {
    super(`required: ${command}`)
    this.name = 'MissingCommandError'
    this.command = command
  }
}

export interface CheckContext {
  exec: Exec
  fetch: typeof fetch
  signal: AbortSignal
  settings: DoctorSettings
  /** Results of the checks that finished so far. */
  results: Results
  /** A random DNS label part, `[a-z0-9]{8}`. */
  random: () => string
  now: () => number
}

export interface CheckOutcome {
  status: Exclude<CheckStatus, 'running'>
  details: Record<string, DetailValue>
  reason?: CheckReason
}

export interface CheckDef {
  id: CheckId
  stage: Stage
  /** Checks of the same stage this one waits for. */
  deps?: CheckId[]
  /** A reason to skip the check, from the results so far. */
  skip?: (results: Results) => CheckReason | null
  run: (ctx: CheckContext) => Promise<CheckOutcome>
}

// ── Helpers ────────────────────────────────────────────────────────────────────

const DNS_LOOKUPS = 5
const GETENT_LIMIT_S = 3
const FETCH_TIMEOUT_MS = 5000
const IPV6_TIMEOUT_MS = 3000
const IPV6_PROBE = 'https://[2606:4700:4700::1111]/cdn-cgi/trace'
const NAMED_HTTPS = 'https://cloudflare.com/cdn-cgi/trace'

/** Throws when the program is not installed. */
function need(res: ExecResult, command: string): ExecResult {
  if (res.missing) throw new MissingCommandError(command)
  return res
}

const round1 = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10)

function pingDetails(host: string, p: PingStats): Record<string, DetailValue> {
  return {
    host,
    sent: p.sent,
    received: p.received,
    lossPct: round1(p.lossPct),
    medianMs: round1(median(p.rtts)),
    jitterMs: round1(jitter(p.rtts)),
    minMs: p.min,
    maxMs: p.max,
    unreachable: p.unreachable,
  }
}

async function ping(ctx: CheckContext, host: string): Promise<PingStats> {
  const res = need(await ctx.exec('ping', ['-n', '-c', '20', '-i', '0.2', '-W', '1', host]), 'ping')
  return parsePing(res.output)
}

/** A host as it goes into a URL (IPv6 in brackets). */
const urlHost = (host: string) => (host.includes(':') ? `[${host}]` : host)

const offline = (r: Results): CheckReason | null =>
  r.status('interface') === 'fail' ? 'offline' : null

const ifaceKind = (r: Results): InterfaceKind | null => {
  const k = r.str('interface', 'kind')
  return k === 'ethernet' || k === 'wifi' || k === 'vpn' ? k : null
}

export type FetchErrorKind = 'tls' | 'dns' | 'timeout' | 'other'

/** What made a `fetch` fail, from the error and its `cause` chain. */
export function classifyFetchError(err: unknown): {
  error: FetchErrorKind
  errorCode: string | null
} {
  let e: unknown = err
  for (let depth = 0; e && depth < 4; depth++) {
    const x = e as { name?: unknown; code?: unknown; cause?: unknown }
    if (x.name === 'AbortError' || x.name === 'TimeoutError') {
      return { error: 'timeout', errorCode: null }
    }
    if (typeof x.code === 'string') {
      const code = x.code
      if (/CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_VERIFY|UNABLE_TO_GET_ISSUER/.test(code)) {
        return { error: 'tls', errorCode: code }
      }
      if (/ENOTFOUND|EAI_AGAIN|EAI_NONAME/.test(code)) return { error: 'dns', errorCode: code }
      if (/TIMEOUT/.test(code)) return { error: 'timeout', errorCode: code }
      return { error: 'other', errorCode: code }
    }
    e = x.cause
  }
  return { error: 'other', errorCode: null }
}

type Timed =
  | { ok: true; ms: number; res: Response }
  | { ok: false; ms: number; error: FetchErrorKind; errorCode: string | null }

async function timedFetch(
  ctx: CheckContext,
  url: string,
  timeoutMs: number,
  init: RequestInit = {}
): Promise<Timed> {
  const t0 = ctx.now()
  try {
    const res = await ctx.fetch(url, {
      cache: 'no-store',
      ...init,
      signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(timeoutMs)]),
    })
    await res.arrayBuffer().catch(() => undefined)
    return { ok: true, ms: ctx.now() - t0, res }
  } catch (err) {
    return { ok: false, ms: ctx.now() - t0, ...classifyFetchError(err) }
  }
}

// ── Checks ─────────────────────────────────────────────────────────────────────

const interfaceCheck: CheckDef = {
  id: 'interface',
  stage: 'local',
  async run(ctx) {
    const routes = parseDefaultRoutes(
      need(await ctx.exec('ip', ['-j', 'route', 'show', 'default']), 'ip').output
    )
    const { route, tied } = pickDefaultRoute(routes)
    const empty = {
      dev: null,
      kind: null,
      gateway: null,
      ipv4: null,
      ipv6: null,
      mac: null,
      mtu: null,
      routes: routes.length,
    }
    if (!route) return { status: 'fail', details: empty }
    const addr = parseAddr(
      (await ctx.exec('ip', ['-j', 'addr', 'show', 'dev', route.dev])).output,
      route.dev
    )
    const details = {
      ...empty,
      dev: route.dev,
      kind: interfaceKind(route.dev),
      gateway: route.gateway,
      ipv4: addr?.ipv4[0] ?? null,
      ipv6: addr?.ipv6Global[0] ?? null,
      mac: addr?.mac ?? null,
      mtu: addr?.mtu ?? null,
    }
    const usable = !!addr && addr.up && (addr.ipv4.length > 0 || addr.ipv6Global.length > 0)
    if (!usable) return { status: 'fail', details }
    return { status: tied ? 'warn' : 'pass', details }
  },
}

const bandOf = (freqMhz: number): string | null =>
  freqMhz <= 0 ? null : freqMhz < 3000 ? '2.4' : freqMhz < 5925 ? '5' : '6'

const linkCheck: CheckDef = {
  id: 'link',
  stage: 'local',
  deps: ['interface'],
  skip: (r) => {
    if (offline(r) || !r.str('interface', 'dev')) return 'offline'
    return ifaceKind(r) === 'vpn' ? 'vpn' : null
  },
  async run(ctx) {
    const dev = ctx.results.str('interface', 'dev')!
    if (!/^[\w.-]+$/.test(dev)) throw new Error(`unexpected interface name: ${dev}`)
    const L = LIMITS.link

    if (ifaceKind(ctx.results) === 'wifi') {
      const res = await ctx.exec('nmcli', [
        '-t',
        '-f',
        'IN-USE,SSID,SIGNAL,CHAN,FREQ,RATE,SECURITY',
        'dev',
        'wifi',
        'list',
        '--rescan',
        'no',
      ])
      const cur = res.missing ? null : currentWifi(parseWifiList(res.output))
      let details: Record<string, DetailValue>
      if (cur) {
        const n = cur.network
        details = {
          kind: 'wifi',
          ssid: n.ssid,
          signal: n.signal,
          channel: n.channel,
          freqMhz: n.freqMhz,
          band: bandOf(n.freqMhz),
          rateMbps: n.rateMbps,
          security: n.security,
          neighbours: cur.neighbours,
        }
      } else {
        const signal = parseProcWireless(
          (await ctx.exec('cat', ['/proc/net/wireless'])).output,
          dev
        )
        if (signal === null) throw new MissingCommandError('nmcli')
        details = { kind: 'wifi', signal, ssid: null, channel: null, band: null, neighbours: null }
      }
      const signal = details.signal as number
      const crowded =
        details.band === '2.4' &&
        ((details.neighbours as number | null) ?? 0) >= L.crowdedNeighbours
      const status =
        signal < L.wifiFailSignal ? 'fail' : signal < L.wifiPassSignal || crowded ? 'warn' : 'pass'
      return { status, details }
    }

    const res = await ctx.exec('cat', [
      `/sys/class/net/${dev}/speed`,
      `/sys/class/net/${dev}/duplex`,
    ])
    const speed = /^(-?\d+)$/m.exec(res.output)
    const speedMbps = speed && Number(speed[1]) > 0 ? Number(speed[1]) : null
    const duplex = /^(full|half)$/m.exec(res.output)?.[1] ?? null
    const status = speedMbps !== null && speedMbps < L.ethernetPassMbps ? 'warn' : 'pass'
    return { status, details: { kind: 'ethernet', speedMbps, duplex } }
  },
}

const clockCheck: CheckDef = {
  id: 'clock',
  stage: 'local',
  async run(ctx) {
    const res = need(
      await ctx.exec('timedatectl', ['show', '-p', 'NTPSynchronized', '-p', 'TimeUSec']),
      'timedatectl'
    )
    const { synced } = parseTimedatectl(res.output)
    if (synced === null) throw new MissingCommandError('timedatectl')
    return { status: synced ? 'pass' : 'warn', details: { synced } }
  },
}

const vpnCheck: CheckDef = {
  id: 'vpn',
  stage: 'local',
  deps: ['interface'],
  async run(ctx) {
    const target = ctx.settings.pingTarget
    const via = parseRouteGet((await ctx.exec('ip', ['-j', 'route', 'get', target])).output)
    const devs = [via?.dev, ctx.results.str('interface', 'dev')].filter((d): d is string => !!d)
    const vpnDev = devs.find((d) => vpnKind(d)) ?? null
    // Only the variable names are read, never their values (they can hold credentials).
    const env = await ctx.exec('sh', ['-c', 'env | cut -d= -f1'])
    const proxies = parseProxyVars(env.output)
    const details = {
      vpn: vpnDev ? vpnKind(vpnDev) : null,
      vpnDev,
      proxy: proxies.length ? proxies.join(', ') : null,
    }
    return { status: vpnDev || proxies.length ? 'warn' : 'pass', details }
  },
}

const gatewayCheck: CheckDef = {
  id: 'gateway',
  stage: 'router',
  skip: (r) => offline(r) ?? (r.str('interface', 'gateway') ? null : 'noGateway'),
  async run(ctx) {
    const host = ctx.results.str('interface', 'gateway')!
    const p = await ping(ctx, host)
    const details = pingDetails(host, p)
    const G = LIMITS.gateway
    const passMs = ifaceKind(ctx.results) === 'wifi' ? G.passMsWifi : G.passMsEthernet
    const med = details.medianMs as number | null
    const jit = (details.jitterMs as number | null) ?? 0
    let status: CheckOutcome['status'] = 'pass'
    if (p.received === 0 || p.lossPct > G.failLossPct) status = 'fail'
    else if (p.lossPct > 0 || jit > G.warnJitterMs || (med !== null && med > passMs)) {
      status = 'warn'
    }
    return { status, details }
  },
}

function dnsNames(ctx: CheckContext): string[] {
  const domains = ctx.settings.dnsDomains.length ? ctx.settings.dnsDomains : ['cloudflare.com']
  return Array.from(
    { length: DNS_LOOKUPS },
    (_, i) => `nd-${ctx.random()}.${domains[i % domains.length]}`
  )
}

async function dnsServers(ctx: CheckContext): Promise<string[]> {
  const dev = ctx.results.str('interface', 'dev') ?? ''
  const res = await ctx.exec('resolvectl', ['dns'])
  const servers = res.missing || res.code !== 0 ? [] : parseResolvectl(res.output, dev)
  if (servers.length) return servers
  return parseResolvConf((await ctx.exec('cat', ['/etc/resolv.conf'])).output)
}

const dnsSystemCheck: CheckDef = {
  id: 'dnsSystem',
  stage: 'dns',
  skip: offline,
  async run(ctx) {
    const servers = await dnsServers(ctx)
    // In parallel, as applications resolve; each lookup is timed by its own process.
    const lookups = await Promise.all(
      dnsNames(ctx).map((name) =>
        // getent is what applications use; `timeout` bounds a resolver that hangs.
        ctx.exec('timeout', [String(GETENT_LIMIT_S), 'getent', 'ahosts', name], {
          timeoutMs: (GETENT_LIMIT_S + 2) * 1000,
        })
      )
    )
    if (lookups.some((res) => res.missing)) throw new MissingCommandError('getent')
    // 0 = found, 2 = no such name (expected); other codes are answers too. 124 = timed out.
    const failed = (res: ExecResult) => res.timedOut || res.code === null || res.code === 124
    const samples = lookups.filter((res) => !failed(res)).map((res) => res.ms)
    const failures = lookups.length - samples.length
    const medianMs = round1(median(samples))
    const D = LIMITS.dns
    const status =
      failures > 0 || medianMs === null || medianMs > D.warnMs
        ? 'fail'
        : medianMs > D.passMs
          ? 'warn'
          : 'pass'
    return {
      status,
      details: { lookups: DNS_LOOKUPS, failures, medianMs, servers: servers.join(', ') || null },
    }
  },
}

const dnsPublicCheck: CheckDef = {
  id: 'dnsPublic',
  stage: 'dns',
  skip: offline,
  async run(ctx) {
    const server = ctx.settings.pingTarget
    // Other random names than the system check, so neither answer comes from a cache.
    const answers = await Promise.all(
      dnsNames(ctx).map(async (name) =>
        parseDig(
          need(
            await ctx.exec('dig', [
              '+tries=1',
              '+time=2',
              '+noall',
              '+comments',
              '+stats',
              `@${server}`,
              name,
              'A',
            ]),
            'dig'
          ).output
        )
      )
    )
    const samples = answers
      .filter((d) => (d.status === 'NOERROR' || d.status === 'NXDOMAIN') && d.queryMs !== null)
      .map((d) => d.queryMs as number)
    const failures = answers.length - samples.length
    return {
      status: samples.length > 0 ? 'pass' : 'fail',
      details: { server, lookups: DNS_LOOKUPS, failures, medianMs: round1(median(samples)) },
    }
  },
}

const internetCheck: CheckDef = {
  id: 'internet',
  stage: 'internet',
  skip: offline,
  async run(ctx) {
    const host = ctx.settings.pingTarget
    const p = await ping(ctx, host)
    const details = pingDetails(host, p)
    const I = LIMITS.internet
    const med = details.medianMs as number | null
    let status: CheckOutcome['status'] = 'pass'
    if (p.received === 0 || p.lossPct > I.failLossPct || (med !== null && med > I.warnMs)) {
      status = 'fail'
    } else if (p.lossPct > 0 || (med !== null && med > I.passMs)) status = 'warn'
    return { status, details }
  },
}

const httpsCheck: CheckDef = {
  id: 'https',
  stage: 'internet',
  skip: offline,
  async run(ctx) {
    const ipUrl = `https://${urlHost(ctx.settings.pingTarget)}/cdn-cgi/trace`
    const [ip, named] = await Promise.all([
      timedFetch(ctx, ipUrl, FETCH_TIMEOUT_MS),
      timedFetch(ctx, NAMED_HTTPS, FETCH_TIMEOUT_MS),
    ])
    const failed = [ip, named].find((x) => !x.ok)
    const ms = Math.round(Math.max(ip.ms, named.ms))
    const details = {
      ipMs: ip.ok ? Math.round(ip.ms) : null,
      namedMs: named.ok ? Math.round(named.ms) : null,
      ms: failed ? null : ms,
      error: failed && !failed.ok ? failed.error : null,
      errorCode: failed && !failed.ok ? failed.errorCode : null,
    }
    const H = LIMITS.https
    const status = failed ? 'fail' : ms < H.passMs ? 'pass' : 'warn'
    return { status, details }
  },
}

const captiveCheck: CheckDef = {
  id: 'captive',
  stage: 'internet',
  skip: offline,
  async run(ctx) {
    const r = await timedFetch(ctx, CAPTIVE_URL, FETCH_TIMEOUT_MS, { redirect: 'manual' })
    if (!r.ok) {
      return { status: 'skipped', reason: 'unreachable', details: { status: null, location: null } }
    }
    const location = r.res.headers.get('location')
    return {
      status: r.res.status === 204 ? 'pass' : 'fail',
      details: { status: r.res.status, location },
    }
  },
}

const ipv6Check: CheckDef = {
  id: 'ipv6',
  stage: 'internet',
  skip: offline,
  async run(ctx) {
    const address = ctx.results.str('interface', 'ipv6')
    if (!address)
      return { status: 'skipped', reason: 'noIpv6', details: { address: null, ms: null } }
    const r = await timedFetch(ctx, IPV6_PROBE, IPV6_TIMEOUT_MS)
    // Informational: a broken IPv6 warns but is never a failure (and is not scored).
    return {
      status: r.ok ? 'pass' : 'warn',
      details: { address, ms: r.ok ? Math.round(r.ms) : null },
    }
  },
}

const mtuCheck: CheckDef = {
  id: 'mtu',
  stage: 'path',
  skip: (r) => {
    if (offline(r)) return 'offline'
    const s = r.status('internet')
    return s === 'pass' || s === 'warn' ? null : 'internetDown'
  },
  async run(ctx) {
    const M = LIMITS.mtu
    let probes = 0
    const probe = async (size: number): Promise<PingStats> => {
      probes++
      const res = need(
        await ctx.exec('ping', [
          '-n',
          '-M',
          'do',
          '-s',
          String(size),
          '-c',
          '1',
          '-W',
          '1',
          ctx.settings.pingTarget,
        ]),
        'ping'
      )
      return parsePing(res.output)
    }
    const done = (payload: number | null): CheckOutcome => {
      const details = { payload, mtu: payload === null ? null : payload + 28, probes }
      if (payload === null) return { status: 'warn', reason: 'unreachable', details }
      const status = payload >= M.fullPayload ? 'pass' : payload >= M.warnPayload ? 'warn' : 'fail'
      return { status, details }
    }

    // The common sizes in parallel: a lost probe costs the whole `-W 1`, so one round of
    // parallel probes (about 1 s) beats a sequential search.
    const sizes: number[] = [...M.candidates]
    const stats = await Promise.all(sizes.map(probe))
    const ok = sizes.filter((_, i) => stats[i].received > 0)
    let best = ok.length ? Math.max(...ok) : null
    // A router (or the kernel's cached path MTU) may have said exactly how big a packet can be.
    const hint = stats.find((p) => p.mtuHint !== null)?.mtuHint ?? null
    if (hint !== null && !ctx.signal.aborted) {
      const hinted = hint - 28
      const failedAbove = sizes.filter((n, i) => stats[i].received === 0 && n > (best ?? 0))
      const below = failedAbove.length ? Math.min(...failedAbove) : M.fullPayload + 1
      const worthTrying = hinted > (best ?? M.minPayload - 1) && hinted < below
      if (worthTrying && !sizes.includes(hinted) && (await probe(hinted)).received > 0) {
        best = hinted
      }
    }
    return done(best)
  },
}

/** The check table, in display order. */
export const CHECKS: CheckDef[] = [
  interfaceCheck,
  linkCheck,
  clockCheck,
  vpnCheck,
  gatewayCheck,
  dnsSystemCheck,
  dnsPublicCheck,
  internetCheck,
  httpsCheck,
  captiveCheck,
  ipv6Check,
  mtuCheck,
]
