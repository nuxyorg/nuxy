const MAC = /\b(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}\b/gi
const IPV4 = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g
/** Colon-separated hex groups; only `::` forms and full 8-group forms are addresses. */
const IPV6_CANDIDATE = /(?:[0-9a-f]{0,4}:){2,7}[0-9a-f]{0,4}/gi

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Replaces IPv4, IPv6 and MAC addresses (and the given secrets, e.g. SSIDs) with
 * placeholders. Times like `01:27:34` are not addresses and stay.
 */
export function maskAddresses(text: string, secrets: readonly string[] = []): string {
  let out = text
  for (const secret of [...secrets].filter(Boolean).sort((a, b) => b.length - a.length)) {
    out = out.replace(new RegExp(escapeRegExp(secret), 'g'), '***')
  }
  out = out.replace(MAC, 'xx:xx:xx:xx:xx:xx')
  out = out.replace(IPV6_CANDIDATE, (m) =>
    m.includes('::') || m.split(':').length === 8 ? 'xxxx::xxxx' : m
  )
  return out.replace(IPV4, 'A.B.C.D')
}

/** The plain-text report: one line per entry, masked unless `mask` is false. */
export function buildReport(
  lines: readonly string[],
  opts: { mask: boolean; secrets: readonly string[] }
): string {
  const text = lines.join('\n')
  return opts.mask ? maskAddresses(text, opts.secrets) : text
}
