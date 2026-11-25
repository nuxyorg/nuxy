export interface DfMount {
  target: string
  usedPct: number
  sizeBytes: number
  availBytes: number
}

/**
 * Parse `df -B1 -P` (POSIX) output. Skips tmpfs/devtmpfs/squashfs and non-/ mounts
 * except a home path when provided.
 */
export function parseDf(text: string, opts: { home?: string | null } = {}): DfMount[] {
  const lines = text.trim().split('\n').slice(1)
  const out: DfMount[] = []
  for (const line of lines) {
    const parts = line.trim().split(/\s+/)
    if (parts.length < 6) continue
    const fstypeOrSize = parts[1]!
    // `df -T -B1 -P` has an extra type column; detect by non-numeric second field.
    let sizeIdx = 1
    if (!/^\d+$/.test(fstypeOrSize)) {
      const type = fstypeOrSize.toLowerCase()
      if (
        type === 'tmpfs' ||
        type === 'devtmpfs' ||
        type === 'squashfs' ||
        type === 'overlay' ||
        type === 'efivarfs'
      ) {
        continue
      }
      sizeIdx = 2
    }
    if (parts.length < sizeIdx + 4) continue
    const sizeBytes = Number(parts[sizeIdx])
    const availBytes = Number(parts[sizeIdx + 2])
    const pctRaw = parts[sizeIdx + 3]!.replace(/%$/, '')
    const target = parts.slice(sizeIdx + 4).join(' ') || parts[parts.length - 1]!
    const usedPct = Number(pctRaw)
    if (![sizeBytes, availBytes, usedPct].every((n) => Number.isFinite(n))) continue
    out.push({ target, usedPct, sizeBytes, availBytes })
  }

  const home = opts.home?.replace(/\/+$/, '') || null
  const interesting = out.filter((m) => {
    if (m.target === '/') return true
    if (home && (m.target === home || home.startsWith(m.target + '/'))) return true
    return false
  })
  // Prefer the most specific home mount + root.
  const root = interesting.find((m) => m.target === '/')
  let homeMount: DfMount | undefined
  if (home) {
    homeMount = interesting
      .filter((m) => m.target !== '/' && (m.target === home || home.startsWith(m.target + '/')))
      .sort((a, b) => b.target.length - a.target.length)[0]
  }
  const selected: DfMount[] = []
  if (root) selected.push(root)
  if (homeMount && homeMount.target !== root?.target) selected.push(homeMount)
  return selected.length > 0 ? selected : out.filter((m) => m.target === '/')
}

export function capacityStatus(
  mounts: readonly DfMount[],
  warnPct: number
): { status: 'pass' | 'warn' | 'fail'; worstPct: number | null; worstTarget: string | null } {
  if (mounts.length === 0) return { status: 'pass', worstPct: null, worstTarget: null }
  let worst = mounts[0]!
  for (const m of mounts) if (m.usedPct > worst.usedPct) worst = m
  if (worst.usedPct >= 98) {
    return { status: 'fail', worstPct: worst.usedPct, worstTarget: worst.target }
  }
  if (worst.usedPct >= warnPct) {
    return { status: 'warn', worstPct: worst.usedPct, worstTarget: worst.target }
  }
  return { status: 'pass', worstPct: worst.usedPct, worstTarget: worst.target }
}
