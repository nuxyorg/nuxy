import type { BlockReason, ContainerRef, UnitRef } from '../shared/process.ts'

export type { BlockReason, ContainerRef, UnitRef }

// ── Raw counters (one read) ───────────────────────────────────────────────────

/** Busy and total jiffies of one CPU line of `/proc/stat`. */
export interface Jiffies {
  busy: number
  total: number
}

export interface CpuStat {
  all: Jiffies
  /** Per online CPU, by index (`cpu3` → 3). */
  cores: Map<number, Jiffies>
}

export interface MemInfo {
  totalKb: number
  availableKb: number
  swapTotalKb: number
  swapFreeKb: number
}

export interface VmStat {
  /** Pages swapped in / out since boot. */
  pswpin: number
  pswpout: number
}

export interface DiskCounters {
  name: string
  readSectors: number
  writeSectors: number
  /** Milliseconds the device had I/O in flight. */
  ioMs: number
}

export interface NetCounters {
  name: string
  rxBytes: number
  txBytes: number
}

export interface PsiLine {
  avg10: number
  avg60: number
  avg300: number
  total: number
}

export interface Psi {
  some: PsiLine
  full: PsiLine | null
}

export type Resource = 'cpu' | 'memory' | 'io'

export type Pressure = Record<Resource, Psi | null>

export interface ProcStat {
  pid: number
  comm: string
  state: string
  ppid: number
  pgid: number
  sid: number
  /** utime + stime, in clock ticks. */
  cpuTicks: number
  /** Start time after boot, in clock ticks: tells a recycled PID apart. */
  startTime: number
  rssPages: number
  threads: number
}

export interface ProcIo {
  readBytes: number
  writeBytes: number
}

export type SensorKind = 'cpu' | 'gpu' | 'nvme' | 'board' | 'other'

export interface Sensor {
  chip: string
  label: string
  kind: SensorKind
  celsius: number
  critCelsius: number | null
}

export interface GpuSample {
  id: string
  vendor: 'amd' | 'nvidia'
  name: string
  busyPct: number | null
  vramUsedBytes: number | null
  vramTotalBytes: number | null
  celsius: number | null
}

export interface BatterySample {
  name: string
  percent: number | null
  status: string
  /** Power draw (discharging) or charge rate, in watts. */
  watts: number | null
  minutesToEmpty: number | null
  minutesToFull: number | null
}

// ── Grouping ──────────────────────────────────────────────────────────────────

export type GroupKind = 'app' | 'service' | 'container' | 'exe' | 'kernel'

export interface GroupRef {
  /** Stable key: `app:firefox`, `service:qbittorrent.service`, `exe:node`, … */
  key: string
  kind: GroupKind
  /** App id, unit name, container id or executable name. */
  id: string
  /** The systemd unit that holds the group (scope or service), when stopping it is possible. */
  unit: UnitRef | null
  container: ContainerRef | null
  /**
   * Part of the OS or the desktop session rather than something the user started: the kernel,
   * system services, the login session, the user manager and its `session.slice` (GNOME Shell,
   * settings daemons, PipeWire), the GNOME session manager.
   */
  system: boolean
}

/** Section of the process table, in display order. */
export type Category = 'apps' | 'background' | 'system'

/** One process of a sample, with its rates and group. */
export interface ProcEntry {
  pid: number
  startTime: number
  comm: string
  ppid: number
  pgid: number
  sid: number
  /** `R`, `S`, `D` (waiting on I/O), `Z`, … */
  state: string
  /** Real UID; null when `status` was not readable. */
  uid: number | null
  /** Command line; null when not readable, empty for kernel threads. */
  argv: string[] | null
  group: GroupRef
  cpuPct: number
  rssBytes: number
  /** Null for processes whose `io` is not readable (other users). */
  ioBps: number | null
}

// ── View (backend → frontend) ─────────────────────────────────────────────────

export type SortKey = 'cpu' | 'memory' | 'io'
export type Level = 'calm' | 'busy' | 'bottleneck'

export interface Culprit {
  key: string
  name: string
  cpuPct: number
  rssBytes: number
  ioBps: number | null
  count: number
  /** Memory culprit: RSS growth over the last ~10 s, in bytes. */
  growthBytes: number
  /** Processes in uninterruptible sleep (state D): usually waiting on I/O. */
  waiting: number
}

export interface Verdict {
  kind: 'calm' | 'heat' | Resource
  level: Level
  /** Where the numbers come from: PSI, or the fallback meters without PSI. */
  source: 'psi' | 'fallback'
  /** PSI `some avg10` (or the fallback metric), in percent. */
  pct: number
  culprit: Culprit | null
  /** IO: the reader / writer is not visible (another user's process). */
  systemIo: boolean
  disk: { name: string; busyPct: number } | null
  swapInBps: number
  availableBytes: number
  heat: { label: string; celsius: number; throttling: boolean } | null
}

export interface CpuMeter {
  pct: number
  cores: Array<number | null>
  load: [number, number, number] | null
  mhz: number | null
  maxMhz: number | null
}

export interface MemoryMeter {
  totalBytes: number
  usedBytes: number
  swapTotalBytes: number
  swapUsedBytes: number
  swapInBps: number
  swapOutBps: number
}

export interface DiskMeter {
  name: string
  readBps: number
  writeBps: number
  busyPct: number
}

export interface NetMeter {
  name: string
  rxBps: number
  txBps: number
}

export interface Meters {
  cpu: CpuMeter
  memory: MemoryMeter
  disks: DiskMeter[]
  nets: NetMeter[]
  sensors: Sensor[]
  gpus: GpuSample[]
  batteries: BatterySample[]
}

/** Last 60 values of the meters, oldest first (for `nuxy-sparkline`). */
export interface History {
  cpu: Array<number | null>
  memory: Array<number | null>
  diskRead: Array<number | null>
  diskWrite: Array<number | null>
  netRx: Array<number | null>
  netTx: Array<number | null>
  gpu: Array<number | null>
  battery: Array<number | null>
}

export interface ProcRow {
  key: string
  pid: number
  name: string
  user: string | null
  cpuPct: number
  rssBytes: number
  ioBps: number | null
  /** Masked command line. */
  commandLine: string
  stop: string | null
  forceStop: string | null
  blocked: BlockReason | null
  category: Category
}

export interface AppRow {
  key: string
  kind: GroupKind
  name: string
  cpuPct: number
  rssBytes: number
  ioBps: number | null
  count: number
  pids: number[]
  /** The unit or container stopped as a whole, for display. */
  unit: string | null
  stop: string | null
  forceStop: string | null
  blocked: BlockReason | null
  category: Category
  pinned: boolean
  expanded: boolean
  children: ProcRow[]
}

export interface SnapshotPayload {
  query?: string
  sort?: SortKey
  groupByApp?: boolean
  expanded?: string[]
}

export interface View {
  at: number
  /** False on the first sample: rates need two. */
  ready: boolean
  verdict: Verdict
  meters: Meters
  history: History
  groupByApp: boolean
  sort: SortKey
  apps: AppRow[]
  procs: ProcRow[]
  processCount: number
  temperatureUnit: 'c' | 'f'
  intervalMs: number
  psi: boolean
  /** The `detailedView` setting: the view the tool opens in. */
  detailedView: boolean
}

export type StopTargetPayload =
  | { kind: 'group'; key: string }
  | { kind: 'process'; pid: number; startTime?: number }

export interface StopProcessPayload {
  target: StopTargetPayload
  force?: boolean
}

export interface Missing {
  program: string
  pkg: string
}

export type StopOutcome =
  | 'stopped'
  | 'gone'
  | 'blocked'
  | 'missing'
  | 'permission'
  | 'cancelled'
  | 'failed'

export interface StopResult {
  outcome: StopOutcome
  display?: string
  reason?: BlockReason
  missing?: Missing
  message?: string
}

export interface EvalPayload {
  text?: string
  glance?: boolean
}

export interface EvalItem {
  id: string
  title: string
  subtitle?: string
  icon?: string
  glanceShort?: string
  execute?: { channel: string; payload: unknown }
}
