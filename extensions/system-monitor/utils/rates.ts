import type {
  CpuStat,
  DiskCounters,
  DiskMeter,
  Jiffies,
  NetCounters,
  NetMeter,
  ProcIo,
  VmStat,
} from '../types.ts'

const SECTOR = 512

/** Growth of a counter; a counter that went backwards (32-bit wrap, driver reset) gives 0. */
export function counterDelta(prev: number, next: number): number {
  const d = next - prev
  return d > 0 ? d : 0
}

const pctOf = (part: number, whole: number) =>
  whole > 0 ? Math.round(Math.min(100, (part / whole) * 100) * 10) / 10 : 0

/** CPU busy % between two `/proc/stat` lines. */
export function cpuPct(prev: Jiffies, next: Jiffies): number {
  return pctOf(counterDelta(prev.busy, next.busy), counterDelta(prev.total, next.total))
}

/** Busy % per CPU index; null for a CPU that is offline in either sample. */
export function coreRates(prev: CpuStat, next: CpuStat): Array<number | null> {
  const max = Math.max(-1, ...next.cores.keys(), ...prev.cores.keys())
  const out: Array<number | null> = []
  for (let i = 0; i <= max; i++) {
    const a = prev.cores.get(i)
    const b = next.cores.get(i)
    out.push(a && b ? cpuPct(a, b) : null)
  }
  return out
}

export function diskRates(
  prev: readonly DiskCounters[],
  next: readonly DiskCounters[],
  seconds: number
): DiskMeter[] {
  const before = new Map(prev.map((d) => [d.name, d]))
  return next.map((d) => {
    const p = before.get(d.name)
    if (!p || seconds <= 0) return { name: d.name, readBps: 0, writeBps: 0, busyPct: 0 }
    return {
      name: d.name,
      readBps: Math.round((counterDelta(p.readSectors, d.readSectors) * SECTOR) / seconds),
      writeBps: Math.round((counterDelta(p.writeSectors, d.writeSectors) * SECTOR) / seconds),
      busyPct: pctOf(counterDelta(p.ioMs, d.ioMs), seconds * 1000),
    }
  })
}

export function netRates(
  prev: readonly NetCounters[],
  next: readonly NetCounters[],
  seconds: number
): NetMeter[] {
  const before = new Map(prev.map((n) => [n.name, n]))
  return next.map((n) => {
    const p = before.get(n.name)
    if (!p || seconds <= 0) return { name: n.name, rxBps: 0, txBps: 0 }
    return {
      name: n.name,
      rxBps: Math.round(counterDelta(p.rxBytes, n.rxBytes) / seconds),
      txBps: Math.round(counterDelta(p.txBytes, n.txBytes) / seconds),
    }
  })
}

export function swapRates(
  prev: VmStat,
  next: VmStat,
  seconds: number,
  pageSize: number
): { inBps: number; outBps: number } {
  if (seconds <= 0) return { inBps: 0, outBps: 0 }
  return {
    inBps: Math.round((counterDelta(prev.pswpin, next.pswpin) * pageSize) / seconds),
    outBps: Math.round((counterDelta(prev.pswpout, next.pswpout) * pageSize) / seconds),
  }
}

/** The counters of one process that rates are computed from. */
export interface ProcCounters {
  pid: number
  /** Tells a recycled PID apart (`/proc/<pid>/stat` field 22). */
  startTime: number
  cpuTicks: number
  /** Null when `/proc/<pid>/io` is not readable (another user's process). */
  io: ProcIo | null
}

export interface ProcRate {
  /** 100 % = one core fully busy. */
  cpuPct: number
  /** Storage read + write bytes per second; null when not visible. */
  ioBps: number | null
}

/**
 * Per-process rates between two samples. `ticksPerCore` is the elapsed jiffies of one CPU
 * (all-CPU total delta / online CPUs), so a process using two full cores shows 200 %.
 * A process is matched with its start time: a recycled PID starts from zero.
 */
export function procRates(
  prev: ReadonlyMap<number, ProcCounters>,
  next: ReadonlyMap<number, ProcCounters>,
  ticksPerCore: number,
  seconds: number
): Map<number, ProcRate> {
  const out = new Map<number, ProcRate>()
  for (const [pid, n] of next) {
    const p = prev.get(pid)
    if (!p || p.startTime !== n.startTime) {
      out.set(pid, { cpuPct: 0, ioBps: n.io ? 0 : null })
      continue
    }
    const cpu =
      ticksPerCore > 0
        ? Math.round((counterDelta(p.cpuTicks, n.cpuTicks) / ticksPerCore) * 1000) / 10
        : 0
    let ioBps: number | null = null
    if (n.io && p.io && seconds > 0) {
      const bytes =
        counterDelta(p.io.readBytes, n.io.readBytes) +
        counterDelta(p.io.writeBytes, n.io.writeBytes)
      ioBps = Math.round(bytes / seconds)
    } else if (n.io) ioBps = 0
    out.set(pid, { cpuPct: cpu, ioBps })
  }
  return out
}
