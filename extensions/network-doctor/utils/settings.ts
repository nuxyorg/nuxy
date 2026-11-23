import type { DoctorSettings } from '../types.ts'

export const DEFAULT_SETTINGS: DoctorSettings = {
  pingTarget: '1.1.1.1',
  dnsDomains: ['cloudflare.com', 'wikipedia.org'],
  keepHistory: true,
  maskAddresses: true,
}

/** An IPv4 / IPv6 address or host name; never something `ping` could read as an option. */
const TARGET = /^[A-Za-z0-9][A-Za-z0-9.:-]{0,252}$/
const DOMAIN = /^(?!-)[a-z0-9-]{1,63}(?:\.(?!-)[a-z0-9-]{1,63})+$/
const MAX_DOMAINS = 4

/** The user's settings, validated; anything unusable falls back to the default. */
export function normalizeSettings(raw: Record<string, unknown>): DoctorSettings {
  const target = typeof raw.pingTarget === 'string' ? raw.pingTarget.trim() : ''
  const domains =
    typeof raw.dnsDomains === 'string'
      ? raw.dnsDomains
          .split(/[\s,]+/)
          .map((d) => d.trim().toLowerCase())
          .filter((d) => DOMAIN.test(d))
          .slice(0, MAX_DOMAINS)
      : []
  return {
    pingTarget: TARGET.test(target) ? target : DEFAULT_SETTINGS.pingTarget,
    dnsDomains: domains.length ? domains : [...DEFAULT_SETTINGS.dnsDomains],
    keepHistory: typeof raw.keepHistory === 'boolean' ? raw.keepHistory : true,
    maskAddresses: typeof raw.maskAddresses === 'boolean' ? raw.maskAddresses : true,
  }
}
