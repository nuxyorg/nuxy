/** `timedatectl show -p NTPSynchronized -p TimeUSec` */
export function parseTimedatectl(text: string): { synced: boolean | null } {
  const m = /^NTPSynchronized=(yes|no)$/m.exec(text)
  return { synced: m ? m[1] === 'yes' : null }
}

/** `resolvectl dns` → the servers of `dev`, else the global ones. */
export function parseResolvectl(text: string, dev: string): string[] {
  let global: string[] = []
  for (const line of text.split('\n')) {
    const m = /^(?:Global|Link \d+ \(([^)]+)\)):\s*(.*)$/.exec(line.trim())
    if (!m) continue
    const servers = m[2].split(/\s+/).filter(Boolean)
    if (m[1] === undefined) global = servers
    else if (m[1] === dev && servers.length > 0) return servers
  }
  return global
}

/** `/etc/resolv.conf` → nameservers. */
export function parseResolvConf(text: string): string[] {
  return [...text.matchAll(/^\s*nameserver\s+(\S+)/gm)].map((m) => m[1])
}

export const PROXY_VARS = [
  'http_proxy',
  'HTTP_PROXY',
  'https_proxy',
  'HTTPS_PROXY',
  'all_proxy',
  'ALL_PROXY',
] as const

/** Output of the proxy probe: one variable name per line, for the ones that are set. */
export function parseProxyVars(text: string): string[] {
  const known = new Set<string>(PROXY_VARS)
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => known.has(l))
}
