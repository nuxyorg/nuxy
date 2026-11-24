// cspell:words hwmon cpufreq cpuinfo DIMM
import type { ReadManyEntry } from '@nuxyorg/core'
import type {
  BatterySample,
  CpuStat,
  DiskCounters,
  GpuSample,
  GroupRef,
  MemInfo,
  NetCounters,
  Pressure,
  ProcIo,
  ProcStat,
  Sensor,
  VmStat,
} from '../types.ts'
import { parseCpuStat, parseLoadavg } from './parse-stat.ts'
import { parseMeminfo, parseVmstat } from './parse-meminfo.ts'
import { parseDiskstats } from './parse-diskstats.ts'
import { parseNetDev } from './parse-net-dev.ts'
import { parsePsi } from './parse-psi.ts'
import { parseCmdline, parseIo, parseProcStat, parseStatus } from './parse-proc.ts'
import { parseSensor, sensorKind } from './parse-hwmon.ts'
import { parseAmdGpu } from './parse-gpu.ts'
import { parseBattery } from './parse-battery.ts'
import { groupOf } from './group.ts'

/** The part of `core.fs` the sampler uses (both read in the extension's own worker). */
export interface SamplerFs {
  readMany(paths: string[], opts?: { maxBytes?: number }): Promise<ReadManyEntry[]>
  readDir(path: string): Promise<Array<{ name: string; isDir: boolean }>>
}

/** `core.fs.readMany` takes at most this many paths per call. */
export const READ_MANY_CHUNK = 4096

export interface SensorSource {
  chip: string
  label: string | null
  /** `temp<N>_crit` text, read once. */
  crit: string | null
  input: string
}

export interface AmdSource {
  id: string
  busy: string
  used: string
  total: string
}

/** What this machine has, found once when the tool opens. */
export interface Hardware {
  sensors: SensorSource[]
  amd: AmdSource[]
  /** An NVIDIA card driven by the proprietary driver (`nvidia-smi` is worth trying). */
  nvidia: { runtimeStatus: string | null } | null
  /** `uevent` of every power supply; `parseBattery` keeps the system battery. */
  batteries: string[]
  freqPaths: string[]
  maxMhz: number | null
}

export interface Identity {
  startTime: number
  uid: number | null
  argv: string[] | null
  group: GroupRef
}

export interface RawProc {
  stat: ProcStat
  io: ProcIo | null
  identity: Identity
}

export interface RawSample {
  /** `Date.now()` when read. */
  at: number
  cpu: CpuStat
  mem: MemInfo
  vm: VmStat
  disks: DiskCounters[]
  nets: NetCounters[]
  load: [number, number, number] | null
  pressure: Pressure
  sensors: Sensor[]
  clocksMhz: number[]
  amdGpus: GpuSample[]
  batteries: BatterySample[]
  procs: RawProc[]
}

async function readAll(
  fs: SamplerFs,
  paths: string[],
  opts?: { maxBytes?: number }
): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>()
  for (let i = 0; i < paths.length; i += READ_MANY_CHUNK) {
    const entries = await fs.readMany(paths.slice(i, i + READ_MANY_CHUNK), opts)
    for (const e of entries) out.set(e.path, e.content)
  }
  return out
}

async function list(fs: SamplerFs, dir: string): Promise<string[]> {
  try {
    return (await fs.readDir(dir)).map((e) => e.name)
  } catch {
    return []
  }
}

const HWMON = '/sys/class/hwmon'
const DRM = '/sys/class/drm'
const POWER = '/sys/class/power_supply'
const cpuDir = (i: number) => `/sys/devices/system/cpu/cpu${i}/cpufreq`

/** Finds the sensors, GPUs, batteries and cpufreq files of this machine. */
export async function discover(fs: SamplerFs, cores: readonly number[]): Promise<Hardware> {
  // hwmon: chip names, then each chip's temp<N>_input with its label and critical value.
  const chips = (await list(fs, HWMON)).filter((n) => /^hwmon\d+$/.test(n))
  const chipFiles = await Promise.all(chips.map((c) => list(fs, `${HWMON}/${c}`)))
  const meta: string[] = []
  chips.forEach((c, i) => {
    meta.push(`${HWMON}/${c}/name`)
    for (const f of chipFiles[i]) {
      if (/^temp\d+_(label|crit)$/.test(f)) meta.push(`${HWMON}/${c}/${f}`)
    }
  })

  const cards = (await list(fs, DRM)).filter((n) => /^card\d+$/.test(n))
  for (const c of cards) {
    meta.push(`${DRM}/${c}/device/vendor`, `${DRM}/${c}/device/uevent`)
    meta.push(`${DRM}/${c}/device/gpu_busy_percent`)
  }
  meta.push('/proc/driver/nvidia/version', `${cpuDir(cores[0] ?? 0)}/cpuinfo_max_freq`)
  const read = await readAll(fs, meta)
  const text = (p: string) => read.get(p) ?? null

  const sensors: SensorSource[] = []
  chips.forEach((c, i) => {
    const chip = text(`${HWMON}/${c}/name`)?.trim()
    // DIMM, Wi-Fi and USB controller sensors are not shown, and some are slow to read.
    if (!chip || sensorKind(chip) === 'other') return
    for (const f of chipFiles[i]) {
      const m = /^temp(\d+)_input$/.exec(f)
      if (!m) continue
      // A drive's composite temperature is the one that matters.
      if (sensorKind(chip) === 'nvme' && m[1] !== '1') continue
      sensors.push({
        chip,
        label: text(`${HWMON}/${c}/temp${m[1]}_label`)?.trim() || null,
        crit: text(`${HWMON}/${c}/temp${m[1]}_crit`)?.trim() || null,
        input: `${HWMON}/${c}/${f}`,
      })
    }
  })

  const amd: AmdSource[] = []
  let nvidia: Hardware['nvidia'] = null
  for (const c of cards) {
    const vendor = text(`${DRM}/${c}/device/vendor`)?.trim().toLowerCase()
    const driver = /^DRIVER=(.*)$/m.exec(text(`${DRM}/${c}/device/uevent`) ?? '')?.[1]
    if (vendor === '0x1002' && text(`${DRM}/${c}/device/gpu_busy_percent`) !== null) {
      const d = `${DRM}/${c}/device`
      amd.push({
        id: c,
        busy: `${d}/gpu_busy_percent`,
        used: `${d}/mem_info_vram_used`,
        total: `${d}/mem_info_vram_total`,
      })
    }
    if (vendor === '0x10de' && driver === 'nvidia' && !nvidia) {
      nvidia = { runtimeStatus: `${DRM}/${c}/device/power/runtime_status` }
    }
  }
  if (!nvidia && text('/proc/driver/nvidia/version') !== null) nvidia = { runtimeStatus: null }

  const supplies = await list(fs, POWER)
  const maxKhz = Number(text(`${cpuDir(cores[0] ?? 0)}/cpuinfo_max_freq`)?.trim())
  return {
    sensors,
    amd,
    nvidia,
    batteries: supplies.map((s) => `${POWER}/${s}/uevent`),
    freqPaths: cores.map((i) => `${cpuDir(i)}/scaling_cur_freq`),
    maxMhz: Number.isFinite(maxKhz) && maxKhz > 0 ? Math.round(maxKhz / 1000) : null,
  }
}

const METERS = {
  stat: '/proc/stat',
  meminfo: '/proc/meminfo',
  vmstat: '/proc/vmstat',
  diskstats: '/proc/diskstats',
  netdev: '/proc/net/dev',
  loadavg: '/proc/loadavg',
  cpu: '/proc/pressure/cpu',
  memory: '/proc/pressure/memory',
  io: '/proc/pressure/io',
}

/**
 * Sensors behind a bus transaction (an NVMe admin command: ~9 ms) are read at most this
 * often; CPU, GPU and board sensors are plain register reads.
 */
export const SLOW_SENSOR_MS = 5000

const isSlow = (s: SensorSource) => sensorKind(s.chip) === 'nvme'

/** Command lines are cut here: enough to recognize and filter a process. */
const IDENTITY_MAX_BYTES = 32 * 1024

/**
 * One sample: the meters, PSI, sensors and every process's `stat` and `io` in one batched
 * `core.fs.readMany`, plus `status`, `cgroup` and `cmdline` of processes not seen before.
 * No host call per process; identities are cached by PID and start time.
 */
export class Sampler {
  private identities = new Map<number, Identity>()
  /** Bytes per page, derived from `VmRSS` / RSS pages of a process (4096 until then). */
  pageSize = 4096
  private pageSizeKnown = false

  private readonly fs: SamplerFs
  private readonly hw: Hardware
  private readonly now: () => number
  private slowAt = -Infinity
  private slowCache = new Map<string, string | null>()

  constructor(fs: SamplerFs, hw: Hardware, now: () => number = () => Date.now()) {
    this.fs = fs
    this.hw = hw
    this.now = now
  }

  /** Every sensor file this sampler reads (slow ones only now and then). */
  sensorInputs(): string[] {
    return this.hw.sensors.map((s) => s.input)
  }

  async sample(): Promise<RawSample> {
    const pids = (await list(this.fs, '/proc')).filter((n) => /^\d+$/.test(n)).map(Number)
    const hw = this.hw
    const readSlow = this.now() - this.slowAt >= SLOW_SENSOR_MS
    if (readSlow) this.slowAt = this.now()
    const paths = [
      ...Object.values(METERS),
      ...hw.sensors.filter((s) => readSlow || !isSlow(s)).map((s) => s.input),
      ...hw.freqPaths,
      ...hw.amd.flatMap((g) => [g.busy, g.used, g.total]),
      ...hw.batteries,
    ]
    for (const pid of pids) paths.push(`/proc/${pid}/stat`, `/proc/${pid}/io`)
    const read = await readAll(this.fs, paths)
    const at = Date.now()
    const text = (p: string) => read.get(p) ?? null

    const stats: Array<{ stat: ProcStat; io: ProcIo | null }> = []
    for (const pid of pids) {
      const raw = text(`/proc/${pid}/stat`)
      const stat = raw ? parseProcStat(raw) : null
      if (stat) stats.push({ stat, io: parseIo(text(`/proc/${pid}/io`)) })
    }
    await this.refreshIdentities(stats.map((s) => s.stat))

    const procs: RawProc[] = []
    for (const s of stats) {
      const identity = this.identities.get(s.stat.pid)
      if (identity) procs.push({ ...s, identity })
    }

    const sensors: Sensor[] = []
    for (const s of hw.sensors) {
      if (readSlow && isSlow(s)) this.slowCache.set(s.input, text(s.input))
      const input = isSlow(s) ? (this.slowCache.get(s.input) ?? null) : text(s.input)
      const sensor = input === null ? null : parseSensor(s.chip, s.label, input, s.crit)
      if (sensor) sensors.push(sensor)
    }
    const clocksMhz = hw.freqPaths
      .map((p) => Number(text(p)?.trim()))
      .filter((k) => Number.isFinite(k) && k > 0)
      .map((k) => Math.round(k / 1000))

    return {
      at,
      cpu: parseCpuStat(text(METERS.stat) ?? ''),
      mem: parseMeminfo(text(METERS.meminfo) ?? ''),
      vm: parseVmstat(text(METERS.vmstat) ?? ''),
      disks: parseDiskstats(text(METERS.diskstats) ?? ''),
      nets: parseNetDev(text(METERS.netdev) ?? ''),
      load: parseLoadavg(text(METERS.loadavg)),
      pressure: {
        cpu: parsePsi(text(METERS.cpu)),
        memory: parsePsi(text(METERS.memory)),
        io: parsePsi(text(METERS.io)),
      },
      sensors,
      clocksMhz,
      amdGpus: hw.amd.map((g) =>
        parseAmdGpu(g.id, { busy: text(g.busy), used: text(g.used), total: text(g.total) })
      ),
      batteries: hw.batteries
        .map((p) => text(p))
        .filter((t): t is string => t !== null)
        .map(parseBattery)
        .filter((b): b is BatterySample => b !== null),
      procs,
    }
  }

  /** Reads `status`, `cgroup` and `cmdline` of new processes; forgets exited ones. */
  private async refreshIdentities(stats: readonly ProcStat[]): Promise<void> {
    const alive = new Set<number>()
    const fresh: ProcStat[] = []
    for (const s of stats) {
      alive.add(s.pid)
      const known = this.identities.get(s.pid)
      if (!known || known.startTime !== s.startTime) fresh.push(s)
    }
    for (const pid of this.identities.keys()) if (!alive.has(pid)) this.identities.delete(pid)
    if (fresh.length === 0) return

    const paths: string[] = []
    for (const s of fresh) {
      paths.push(`/proc/${s.pid}/status`, `/proc/${s.pid}/cgroup`, `/proc/${s.pid}/cmdline`)
    }
    const read = await readAll(this.fs, paths, { maxBytes: IDENTITY_MAX_BYTES })
    for (const s of fresh) {
      const statusText = read.get(`/proc/${s.pid}/status`) ?? null
      const status = statusText === null ? null : parseStatus(statusText)
      const cmdline = read.get(`/proc/${s.pid}/cmdline`) ?? null
      this.identities.set(s.pid, {
        startTime: s.startTime,
        uid: status?.uid ?? null,
        argv: cmdline === null ? null : parseCmdline(cmdline),
        group: groupOf(read.get(`/proc/${s.pid}/cgroup`) ?? '', s),
      })
      if (!this.pageSizeKnown && status?.vmRssKb && s.rssPages > 0)
        this.learnPageSize(status.vmRssKb, s.rssPages)
    }
  }

  private learnPageSize(vmRssKb: number, rssPages: number): void {
    const bytes = (vmRssKb * 1024) / rssPages
    // Round to a power of two: VmRSS and the RSS page count are read a moment apart.
    const size = 2 ** Math.round(Math.log2(bytes))
    if (size >= 4096 && size <= 65536) {
      this.pageSize = size
      this.pageSizeKnown = true
    }
  }
}
