export interface MdArray {
  name: string
  level: string | null
  state: string
  degraded: boolean
  recovering: boolean
}

/** Parse `/proc/mdstat` into array rows. */
export function parseMdstat(text: string): MdArray[] {
  const out: MdArray[] = []
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const m = line.match(/^(md\d+)\s*:\s*(\S+)\s+(\S+)/)
    if (!m) continue
    const name = m[1]!
    const state = m[2]!
    const level = m[3]!.startsWith('raid') ? m[3]! : null
    let recovering = false
    let degraded = state !== 'active' && state !== 'active(auto-read-only)'
    // Look ahead for recovery / reshape / resync lines and [UU_U] patterns.
    for (let j = i + 1; j < lines.length && !/^(md\d+|unused)/.test(lines[j]!); j++) {
      const next = lines[j]!
      if (/recovery|resync|reshape/i.test(next)) recovering = true
      if (/\[[U_]+\]/.test(next) && next.includes('_')) degraded = true
    }
    if (state.includes('inactive') || state.includes('FAILED')) degraded = true
    out.push({ name, level, state, degraded, recovering })
  }
  return out
}

export function raidStatus(
  arrays: readonly MdArray[],
  sysfsDegraded: readonly string[] = []
): { status: 'pass' | 'warn' | 'fail' | 'skip'; degraded: number; recovering: number } {
  const names = new Set(arrays.map((a) => a.name))
  for (const n of sysfsDegraded) names.add(n)
  if (names.size === 0 && arrays.length === 0) {
    return { status: 'skip', degraded: 0, recovering: 0 }
  }
  const recovering = arrays.filter((a) => a.recovering).length
  const degraded =
    arrays.filter((a) => a.degraded).length +
    sysfsDegraded.filter((n) => !arrays.some((a) => a.name === n && a.degraded)).length
  if (degraded > 0) return { status: 'fail', degraded, recovering }
  if (recovering > 0) return { status: 'warn', degraded, recovering }
  return { status: 'pass', degraded: 0, recovering: 0 }
}
