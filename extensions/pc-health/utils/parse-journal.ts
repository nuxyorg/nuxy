/** Patterns that indicate hardware trouble in kernel logs. */
const PATTERNS: Array<{ re: RegExp; tag: string }> = [
  { re: /\bmce\b|machine check|Hardware Error/i, tag: 'mce' },
  { re: /I\/O error|blk_update_request|Buffer I\/O error/i, tag: 'io' },
  { re: /\bnvme\b.*(error|fail|timeout|reset)|nvme.*abort/i, tag: 'nvme' },
  { re: /thermal.*throttl|CPU.*throttl|overheating/i, tag: 'thermal' },
  { re: /amdgpu.*(hang|reset|ring)|GPU hang|Xid /i, tag: 'gpu' },
  { re: /EXT4-fs error|BTRFS.*(error|corrupt)|XFS.*(error|corruption)/i, tag: 'fs' },
]

export interface JournalHit {
  tag: string
  line: string
}

export function parseHardwareErrors(journalText: string, limit = 20): JournalHit[] {
  const hits: JournalHit[] = []
  const seen = new Set<string>()
  for (const line of journalText.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    for (const { re, tag } of PATTERNS) {
      if (!re.test(trimmed)) continue
      const key = `${tag}:${trimmed.slice(0, 80)}`
      if (seen.has(key)) break
      seen.add(key)
      hits.push({ tag, line: trimmed.slice(0, 200) })
      break
    }
    if (hits.length >= limit) break
  }
  return hits
}

export function hardwareErrorStatus(hits: readonly JournalHit[]): {
  status: 'pass' | 'warn' | 'fail'
  count: number
  tags: string
} {
  if (hits.length === 0) return { status: 'pass', count: 0, tags: '' }
  const tags = [...new Set(hits.map((h) => h.tag))].sort().join(',')
  const severe = hits.some((h) => h.tag === 'mce' || h.tag === 'io' || h.tag === 'nvme')
  return { status: severe ? 'fail' : 'warn', count: hits.length, tags }
}
