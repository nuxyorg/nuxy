// cspell:words cgnat
import type { Conversion, ConversionContext, Kind } from '../../types.ts'

export interface Ip {
  version: 4 | 6
  value: bigint
}

const V4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/

function parseV4(s: string): bigint | null {
  if (!V4.test(s)) return null
  return s.split('.').reduce((acc, part) => (acc << 8n) | BigInt(part), 0n)
}

function parseV6(s: string): bigint | null {
  if (!/^[0-9a-f:.]+$/i.test(s) || !s.includes(':')) return null
  let tail: bigint | null = null
  let text = s
  const lastColon = s.lastIndexOf(':')
  if (s.slice(lastColon + 1).includes('.')) {
    tail = parseV4(s.slice(lastColon + 1))
    if (tail === null) return null
    text = `${s.slice(0, lastColon + 1)}0:0`
  }
  const halves = text.split('::')
  if (halves.length > 2) return null
  const groups = (h: string) => (h === '' ? [] : h.split(':'))
  const head = groups(halves[0])
  const rest = halves.length === 2 ? groups(halves[1]) : []
  const missing = 8 - head.length - rest.length
  if (halves.length === 1 ? head.length !== 8 : missing < 1) return null
  const all = [...head, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...rest]
  if (!all.every((g) => /^[0-9a-f]{1,4}$/i.test(g))) return null
  let value = all.reduce((acc, g) => (acc << 16n) | BigInt(`0x${g}`), 0n)
  if (tail !== null) value = (value & ~0xffffffffn) | tail
  return value
}

export function parseIp(s: string): Ip | null {
  const v4 = parseV4(s)
  if (v4 !== null) return { version: 4, value: v4 }
  const v6 = parseV6(s)
  return v6 === null ? null : { version: 6, value: v6 }
}

const bitsOf = (v: 4 | 6) => (v === 4 ? 32 : 128)

export function formatIp(ip: Ip): string {
  if (ip.version === 4) {
    return [24n, 16n, 8n, 0n].map((s) => String((ip.value >> s) & 0xffn)).join('.')
  }
  const groups = Array.from({ length: 8 }, (_, i) =>
    ((ip.value >> BigInt((7 - i) * 16)) & 0xffffn).toString(16)
  )
  // RFC 5952: compress the longest run (2+) of zero groups.
  let best = -1
  let bestLen = 0
  for (let i = 0; i < 8; ) {
    if (groups[i] !== '0') {
      i++
      continue
    }
    let j = i
    while (j < 8 && groups[j] === '0') j++
    if (j - i > bestLen && j - i >= 2) {
      best = i
      bestLen = j - i
    }
    i = j
  }
  if (best < 0) return groups.join(':')
  return `${groups.slice(0, best).join(':')}::${groups.slice(best + bestLen).join(':')}`
}

function expandV6(value: bigint): string {
  return Array.from({ length: 8 }, (_, i) =>
    ((value >> BigInt((7 - i) * 16)) & 0xffffn).toString(16).padStart(4, '0')
  ).join(':')
}

interface Block {
  prefix: string
  kind: string
}

const V4_BLOCKS: Block[] = [
  { prefix: '0.0.0.0/8', kind: 'unspecified' },
  { prefix: '10.0.0.0/8', kind: 'private' },
  { prefix: '100.64.0.0/10', kind: 'cgnat' },
  { prefix: '127.0.0.0/8', kind: 'loopback' },
  { prefix: '169.254.0.0/16', kind: 'linkLocal' },
  { prefix: '172.16.0.0/12', kind: 'private' },
  { prefix: '192.0.2.0/24', kind: 'documentation' },
  { prefix: '192.168.0.0/16', kind: 'private' },
  { prefix: '198.51.100.0/24', kind: 'documentation' },
  { prefix: '203.0.113.0/24', kind: 'documentation' },
  { prefix: '224.0.0.0/4', kind: 'multicast' },
  { prefix: '255.255.255.255/32', kind: 'broadcast' },
  { prefix: '240.0.0.0/4', kind: 'reserved' },
]

const V6_BLOCKS: Block[] = [
  { prefix: '::/128', kind: 'unspecified' },
  { prefix: '::1/128', kind: 'loopback' },
  { prefix: '::ffff:0:0/96', kind: 'mapped' },
  { prefix: '2001:db8::/32', kind: 'documentation' },
  { prefix: 'fc00::/7', kind: 'uniqueLocal' },
  { prefix: 'fe80::/10', kind: 'linkLocal' },
  { prefix: 'ff00::/8', kind: 'multicast' },
  { prefix: '2000::/3', kind: 'public' },
]

function mask(version: 4 | 6, prefix: number): bigint {
  const bits = bitsOf(version)
  return ((1n << BigInt(bits)) - 1n) ^ ((1n << BigInt(bits - prefix)) - 1n)
}

function inBlock(ip: Ip, block: string): boolean {
  const [addr, len] = block.split('/')
  const base = parseIp(addr)!
  if (base.version !== ip.version) return false
  const m = mask(ip.version, Number(len))
  return (ip.value & m) === (base.value & m)
}

export function classify(ip: Ip): string {
  const blocks = ip.version === 4 ? V4_BLOCKS : V6_BLOCKS
  const hit = blocks.find((b) => inBlock(ip, b.prefix))
  if (hit) return hit.kind
  return ip.version === 4 ? 'public' : 'reserved'
}

interface ParsedInput {
  ip: Ip
  prefix: number | null
  other: Ip | null
}

function parseInput(input: string): ParsedInput | null {
  if (input.length > 100) return null
  const [first, second, ...rest] = input.split(/\s+/)
  if (rest.length) return null
  const [addr, len, extra] = first.split('/')
  if (extra !== undefined) return null
  const ip = parseIp(addr)
  if (!ip) return null
  let prefix: number | null = null
  if (len !== undefined) {
    if (!/^\d{1,3}$/.test(len) || Number(len) > bitsOf(ip.version)) return null
    prefix = Number(len)
  }
  let other: Ip | null = null
  if (second !== undefined) {
    if (prefix === null) return null
    other = parseIp(second)
    if (!other || other.version !== ip.version) return null
  }
  return { ip, prefix, other }
}

function blockConversions(p: ParsedInput, prefix: number, ctx: ConversionContext): Conversion[] {
  const { t } = ctx
  const { version } = p.ip
  const bits = bitsOf(version)
  const m = mask(version, prefix)
  const network = p.ip.value & m
  const last = network | (((1n << BigInt(bits)) - 1n) ^ m)
  const size = 1n << BigInt(bits - prefix)
  const ip = (value: bigint) => formatIp({ version, value })
  const cidr = `${ip(network)}/${prefix}`

  let first = network
  let lastHost = last
  let hosts = size
  if (version === 4 && prefix < 31) {
    first = network + 1n
    lastHost = last - 1n
    hosts = size - 2n
  }
  const hostCount = hosts <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(hosts) : null
  const countText = hostCount !== null ? String(hostCount) : `2^${bits - prefix}`

  const list: Conversion[] = [
    {
      id: 'range',
      label: t('cidr.range'),
      inline: true,
      run: () =>
        t(
          'cidr.rangeValue',
          { first: ip(network), last: ip(last), count: countText },
          hostCount ?? 2
        ),
    },
    { id: 'network', label: t('cidr.network'), run: () => cidr },
  ]
  if (version === 4) list.push({ id: 'broadcast', label: t('cidr.broadcast'), run: () => ip(last) })
  list.push(
    { id: 'first', label: t('cidr.first'), run: () => ip(first) },
    { id: 'last', label: t('cidr.last'), run: () => ip(lastHost) },
    { id: 'hosts', label: t('cidr.hosts'), run: () => hosts.toString() }
  )
  if (version === 4) {
    list.push(
      { id: 'mask', label: t('cidr.mask'), run: () => ip(m) },
      { id: 'wildcard', label: t('cidr.wildcard'), run: () => ip(m ^ 0xffffffffn) }
    )
  }
  list.push({
    id: 'type',
    label: t('cidr.type'),
    run: () => t(`cidr.kind.${classify({ version, value: network })}`),
  })
  if (p.other) {
    const other = p.other
    const inside = (other.value & m) === network
    const otherText = formatIp(other)
    list.push({
      id: 'contains',
      label: t('cidr.contains', { ip: otherText }),
      run: () => t(inside ? 'cidr.inside' : 'cidr.outside', { ip: otherText, cidr }),
    })
  }
  return list
}

export const cidrKind: Kind = {
  kind: 'cidr',

  detect(input) {
    const p = parseInput(input)
    if (!p) return 0
    return p.prefix === null ? 0.85 : 0.95
  },

  conversions(input, ctx): Conversion[] {
    const p = parseInput(input)
    if (!p) return []
    if (p.prefix !== null) return blockConversions(p, p.prefix, ctx)
    const { t } = ctx
    const { ip } = p
    const list: Conversion[] = [
      { id: 'type', label: t('cidr.type'), run: () => t(`cidr.kind.${classify(ip)}`) },
    ]
    if (ip.version === 4) {
      list.push(
        { id: 'integer', label: t('cidr.integer'), run: () => ip.value.toString() },
        {
          id: 'binary',
          label: t('cidr.binary'),
          run: () =>
            formatIp(ip)
              .split('.')
              .map((o) => Number(o).toString(2).padStart(8, '0'))
              .join('.'),
        },
        {
          id: 'reverse',
          label: t('cidr.reverse'),
          run: () => `${formatIp(ip).split('.').reverse().join('.')}.in-addr.arpa`,
        }
      )
    } else {
      list.push(
        { id: 'expanded', label: t('cidr.expanded'), run: () => expandV6(ip.value) },
        { id: 'compressed', label: t('cidr.compressed'), run: () => formatIp(ip) }
      )
    }
    return list
  },
}
