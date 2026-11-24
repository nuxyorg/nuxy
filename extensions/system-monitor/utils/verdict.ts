import type {
  Culprit,
  DiskMeter,
  Level,
  MemInfo,
  Pressure,
  Resource,
  Sensor,
  Verdict,
} from '../types.ts'

/** Per-app totals the verdict picks its culprit from. */
export type GroupStat = Culprit

/** PSI `some avg10` thresholds in percent: [busy from, bottleneck above]. */
export const PSI_THRESHOLDS: Record<Resource, [number, number]> = {
  cpu: [10, 40],
  memory: [5, 20],
  io: [10, 40],
}

/** Without PSI: CPU %, used memory % (100 − available) and disk busy %. */
export const FALLBACK_THRESHOLDS: Record<Resource, [number, number]> = {
  cpu: [70, 90],
  memory: [85, 95],
  io: [50, 90],
}

/** Within this many °C of a sensor's critical value counts as hot. */
export const HOT_MARGIN = 5
/** A CPU or GPU sensor without a critical value (AMD `Tctl`) is hot from here. */
export const HOT_DEFAULT = 95
/** Hot and below this share of the maximum clock: the CPU is throttling. */
export const THROTTLE_RATIO = 0.7
/** A memory culprit "grows" from this many bytes over the growth window. */
export const GROWTH_MIN = 64 * 1024 * 1024
/** Below this, a visible process is not what keeps the disk busy. */
export const IO_CULPRIT_MIN = 512 * 1024

const RANK: Record<Level, number> = { calm: 0, busy: 1, bottleneck: 2 }
/** At the same level: memory pressure causes IO and CPU stalls (swapping), IO causes CPU wait. */
const PRIORITY: Resource[] = ['memory', 'io', 'cpu']

export function levelOf(
  resource: Resource,
  pct: number,
  thresholds: Record<Resource, [number, number]> = PSI_THRESHOLDS
): Level {
  const [busy, bottleneck] = thresholds[resource]
  if (pct > bottleneck) return 'bottleneck'
  if (pct >= busy) return 'busy'
  return 'calm'
}

export interface VerdictInput {
  pressure: Pressure
  /** Total CPU busy %. */
  cpuPct: number
  mem: MemInfo
  swapInBps: number
  disks: DiskMeter[]
  apps: GroupStat[]
  sensors: Sensor[]
  /** Average current clock and the maximum clock of the CPUs. */
  cpuMhz: number | null
  cpuMaxMhz: number | null
}

function maxBy<T>(list: readonly T[], value: (x: T) => number): T | null {
  let best: T | null = null
  let bestValue = -Infinity
  for (const x of list) {
    const v = value(x)
    if (v > bestValue) {
      best = x
      bestValue = v
    }
  }
  return best
}

function heatOf(input: VerdictInput): Verdict['heat'] {
  const hot = input.sensors.filter(
    (s) =>
      (s.kind === 'cpu' || s.kind === 'gpu') &&
      s.celsius >= (s.critCelsius !== null ? s.critCelsius - HOT_MARGIN : HOT_DEFAULT)
  )
  const worst = maxBy(hot, (s) => s.celsius)
  if (!worst) return null
  const throttling =
    hot.some((s) => s.kind === 'cpu') &&
    input.cpuMhz !== null &&
    input.cpuMaxMhz !== null &&
    input.cpuMaxMhz > 0 &&
    input.cpuMhz < input.cpuMaxMhz * THROTTLE_RATIO
  return { label: worst.label, celsius: worst.celsius, throttling }
}

function culpritOf(resource: Resource, apps: readonly GroupStat[]): GroupStat | null {
  if (resource === 'cpu') return maxBy(apps, (a) => a.cpuPct)
  if (resource === 'memory') {
    const growing = maxBy(
      apps.filter((a) => a.growthBytes >= GROWTH_MIN),
      (a) => a.growthBytes
    )
    return growing ?? maxBy(apps, (a) => a.rssBytes)
  }
  const reader = maxBy(
    apps.filter((a) => a.ioBps !== null && a.ioBps >= IO_CULPRIT_MIN),
    (a) => a.ioBps ?? 0
  )
  // Another user's reader is invisible; a process stuck in state D still shows who waits.
  return (
    reader ??
    maxBy(
      apps.filter((a) => a.waiting > 0),
      (a) => a.waiting
    )
  )
}

/**
 * The one-line answer to "what is slowing the machine down": the resource with the highest
 * pressure level (PSI `some avg10`, or CPU % / available memory / disk busy % without PSI),
 * memory before IO before CPU at the same level, and the app most responsible for it.
 * A throttling CPU wins over everything; a hot sensor is reported when nothing is a bottleneck.
 */
export function verdictOf(input: VerdictInput): Verdict {
  const psi = input.pressure.cpu !== null || input.pressure.memory !== null
  const busiest = maxBy(input.disks, (d) => d.busyPct)
  const disk = busiest ? { name: busiest.name, busyPct: busiest.busyPct } : null
  const totalBytes = input.mem.totalKb * 1024
  const availableBytes = input.mem.availableKb * 1024

  const pctOf = (r: Resource): number => {
    if (psi) return input.pressure[r]?.some.avg10 ?? 0
    if (r === 'cpu') return input.cpuPct
    if (r === 'memory') {
      return totalBytes > 0 ? Math.round((1 - availableBytes / totalBytes) * 100) : 0
    }
    return disk?.busyPct ?? 0
  }
  const thresholds = psi ? PSI_THRESHOLDS : FALLBACK_THRESHOLDS

  let resource: Resource = 'cpu'
  let level: Level = 'calm'
  for (const r of PRIORITY) {
    const l = levelOf(r, pctOf(r), thresholds)
    if (RANK[l] > RANK[level]) {
      resource = r
      level = l
    }
  }

  const heat = heatOf(input)
  const base = {
    source: psi ? ('psi' as const) : ('fallback' as const),
    systemIo: false,
    disk,
    swapInBps: input.swapInBps,
    availableBytes,
    heat,
  }
  if (heat && (heat.throttling || RANK[level] < RANK.bottleneck)) {
    return {
      ...base,
      kind: 'heat',
      level: heat.throttling ? 'bottleneck' : 'busy',
      pct: heat.celsius,
      culprit: heat.throttling ? culpritOf('cpu', input.apps) : null,
    }
  }
  if (level === 'calm') return { ...base, kind: 'calm', level, pct: 0, culprit: null }
  const culprit = culpritOf(resource, input.apps)
  return {
    ...base,
    kind: resource,
    level,
    pct: pctOf(resource),
    culprit,
    systemIo: resource === 'io' && culprit === null,
  }
}
