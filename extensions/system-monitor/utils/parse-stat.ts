import type { CpuStat, Jiffies } from '../types.ts'

/**
 * One `cpu` line → busy / total jiffies. Fields: user nice system idle iowait irq softirq
 * steal (guest and guest_nice are already counted in user and nice). Idle and iowait are
 * not busy.
 */
function jiffiesOf(fields: number[]): Jiffies {
  const [user = 0, nice = 0, system = 0, idle = 0, iowait = 0, irq = 0, softirq = 0, steal = 0] =
    fields
  const busy = user + nice + system + irq + softirq + steal
  return { busy, total: busy + idle + iowait }
}

/** `/proc/stat` → all CPUs and each online CPU by index. */
export function parseCpuStat(text: string): CpuStat {
  let all: Jiffies = { busy: 0, total: 0 }
  const cores = new Map<number, Jiffies>()
  for (const line of text.split('\n')) {
    if (!line.startsWith('cpu')) continue
    const parts = line.trim().split(/\s+/)
    const fields = parts.slice(1).map(Number)
    if (fields.some((n) => !Number.isFinite(n))) continue
    if (parts[0] === 'cpu') all = jiffiesOf(fields)
    else {
      const index = Number(parts[0].slice(3))
      if (Number.isInteger(index)) cores.set(index, jiffiesOf(fields))
    }
  }
  return { all, cores }
}

/** `/proc/loadavg` → the 1, 5 and 15 minute load averages. */
export function parseLoadavg(text: string | null): [number, number, number] | null {
  const parts = (text ?? '').trim().split(/\s+/).slice(0, 3).map(Number)
  if (parts.length < 3 || parts.some((n) => !Number.isFinite(n))) return null
  return [parts[0], parts[1], parts[2]]
}
