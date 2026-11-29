// cspell:words yavaş sistem bellek işlem görev yöneticisi
import type { CoreContext } from '@nuxyorg/extension-sdk'
import { PKEXEC_CANDIDATES, type StopCommand, type StopPlan } from '../shared/process.ts'
import { runElevated, unwrapPkexec } from '../shared/elevated.ts'
import type {
  EvalItem,
  EvalPayload,
  GpuSample,
  History,
  Level,
  Missing,
  ProcEntry,
  Resource,
  SnapshotPayload,
  SortKey,
  StopProcessPayload,
  StopResult,
  View,
} from './types.ts'
import { discover, Sampler, type Hardware, type RawSample } from './utils/sampler.ts'
import {
  coreRates,
  counterDelta,
  cpuPct,
  diskRates,
  netRates,
  procRates,
  swapRates,
} from './utils/rates.ts'
import type { ProcCounters } from './utils/rates.ts'
import { Ring } from './utils/ring.ts'
import { buildApps, buildProcs, groupStats, stopDecision, type RowContext } from './utils/rows.ts'
import { levelOf, verdictOf } from './utils/verdict.ts'
import { desktopCandidates, parseDesktopName } from './utils/group.ts'
import { NVIDIA_SMI_ARGS, parseNvidiaSmi } from './utils/parse-gpu.ts'
import { parseCpuStat, parseLoadavg } from './utils/parse-stat.ts'
import { parseMeminfo } from './utils/parse-meminfo.ts'
import { parsePsi } from './utils/parse-psi.ts'
import { parseProcStat } from './utils/parse-proc.ts'
import { gib } from './utils/format.ts'

export const EXT_ID = 'com.nuxy.system-monitor'

/** Which package provides each program, for the "required: X" message. */
const PACKAGES: Record<string, string> = {
  kill: 'procps-ng',
  systemctl: 'systemd',
  docker: 'docker',
  podman: 'podman',
  pkexec: 'polkit',
  'nvidia-smi': 'nvidia-utils',
  timeout: 'coreutils',
}

/** `core.shell.exec` has no time limit: every command runs under `timeout`, in seconds. */
const LIMIT = { kill: 5, unit: 30, container: 40, elevated: 120, nvidia: 2 }

/** `nvidia-smi` takes ~30 ms and wakes the driver: at most this often. */
const NVIDIA_EVERY_MS = 2000
/** A previous sample older than this is not used for rates (the tool was paused or hidden). */
const STALE_MS = 10_000
/** Pause between the two samples of the first snapshot, so its rates mean something. */
const WARMUP_MS = 250
/** Samples of RSS kept per app for the memory culprit's growth (~10 s at 1 s). */
const GROWTH_WINDOW = 10
const SETTINGS_TTL_MS = 5000

const GLANCE_PATHS = [
  '/proc/loadavg',
  '/proc/meminfo',
  '/proc/pressure/cpu',
  '/proc/pressure/memory',
  '/proc/pressure/io',
]

/** Omnibar words that offer the tool (whole word, or a prefix of 3+ letters). */
const KEYWORDS = [
  'top',
  'htop',
  'cpu',
  'ram',
  'memory',
  'slow',
  'process',
  'processes',
  'task manager',
  'system monitor',
  'yavaş',
  'sistem',
  'bellek',
  'işlem',
  'görev yöneticisi',
  'システム',
  'メモリ',
  'プロセス',
  'タスクマネージャー',
]

export function matchesKeyword(text: string): boolean {
  const q = text.trim().toLocaleLowerCase()
  if (!q) return false
  return KEYWORDS.some((k) => k === q || (q.length >= 3 && k.startsWith(q)))
}

export interface MonitorEnv {
  /** Nuxy's own PID: the worker shares the main process. */
  selfPid: number
  selfUid: number
  /** Pause between the two samples of a first snapshot (tests: 0). */
  warmupMs?: number
  now?: () => number
}

interface Settings {
  intervalMs: number
  groupByApp: boolean
  showKernelThreads: boolean
  temperatureUnit: 'c' | 'f'
  detailedView: boolean
}

type HistoryRings = Record<keyof History, Ring>

interface Session {
  hw: Hardware
  sampler: Sampler
  prev: RawSample | null
  prevCounters: Map<number, ProcCounters>
  history: HistoryRings
  growth: Map<string, Ring>
  names: Map<string, string>
  namesTried: Set<string>
  users: Map<number, string>
  pkexec: string | null
  nvidia: { at: number; gpus: GpuSample[]; missing: boolean }
  procs: ProcEntry[]
  settings: Settings
  settingsAt: number
}

type Run =
  | { ok: true; code: number; stdout: string; stderr: string }
  | { ok: false; missing: Missing }

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

function missing(program: string): Missing {
  const name = program.slice(program.lastIndexOf('/') + 1)
  return { program: name, pkg: PACKAGES[name] ?? name }
}

function parsePasswd(text: string): Map<number, string> {
  const out = new Map<number, string>()
  for (const line of text.split('\n')) {
    const f = line.split(':')
    if (f.length >= 3 && /^\d+$/.test(f[2])) out.set(Number(f[2]), f[0])
  }
  return out
}

function newHistory(): HistoryRings {
  return {
    cpu: new Ring(),
    memory: new Ring(),
    diskRead: new Ring(),
    diskWrite: new Ring(),
    netRx: new Ring(),
    netTx: new Ring(),
    gpu: new Ring(),
    battery: new Ring(),
  }
}

const SORTS: readonly SortKey[] = ['memory', 'cpu', 'io']

export function createSystemMonitor(core: CoreContext, env: MonitorEnv): void {
  core.registry.registerTool({ name: 'system-monitor' })
  core.registry.registerProvider({ name: 'system-monitor' })

  const now = env.now ?? (() => Date.now())
  const warmupMs = env.warmupMs ?? WARMUP_MS
  const t = (key: string, vars?: Record<string, string | number>) => core.i18n.t(key, vars)
  let session: Session | null = null
  let starting: Promise<Session> | null = null

  /** `pkexec <program> …` through `core.elevate`: no password while an admin session is open. */
  async function elevated(command: StopCommand, secs: number): Promise<Run> {
    const { cmd, args } = unwrapPkexec(command)
    const res = await runElevated(core, cmd, args, secs)
    return res.ok ? res : { ok: false, missing: missing(res.missing) }
  }

  async function run(cmd: string, args: string[], secs: number): Promise<Run> {
    try {
      const res = await core.shell.exec('timeout', ['-k', '2', String(secs), cmd, ...args], {
        maxBuffer: 1024 * 1024,
      })
      const stderr = res.stderr ?? ''
      // timeout exits 127 when it cannot find the program.
      if (res.code === 127 && /failed to run command|No such file/i.test(stderr)) {
        return { ok: false, missing: missing(cmd) }
      }
      return { ok: true, code: res.code, stdout: res.stdout ?? '', stderr }
    } catch (err) {
      core.logger.warn(`system-monitor: timeout unavailable: ${String(err)}`)
      return { ok: false, missing: missing('timeout') }
    }
  }

  async function setting<T>(key: string, fallback: T): Promise<T> {
    try {
      const v = await core.settings.read<unknown>(key)
      if (v === null || v === undefined) return fallback
      if (typeof fallback === 'number') {
        const n = Number(v)
        return (Number.isFinite(n) && n > 0 ? n : fallback) as T
      }
      if (typeof fallback === 'boolean') return (v === true || v === 'true') as T
      return v as T
    } catch {
      return fallback
    }
  }

  async function readSettings(): Promise<Settings> {
    const [intervalMs, groupByApp, showKernelThreads, unit, detailedView] = await Promise.all([
      setting('intervalMs', 1000),
      setting('groupByApp', true),
      setting('showKernelThreads', false),
      setting('temperatureUnit', 'c'),
      setting('detailedView', false),
    ])
    return {
      intervalMs: Math.min(5000, Math.max(250, intervalMs)),
      groupByApp,
      showKernelThreads,
      temperatureUnit: unit === 'f' ? 'f' : 'c',
      detailedView,
    }
  }

  async function findPkexec(): Promise<string | null> {
    for (const p of PKEXEC_CANDIDATES) {
      if (await core.fs.fileExists(p).catch(() => false)) return p
    }
    return null
  }

  async function loadUsers(): Promise<Map<number, string>> {
    try {
      return parsePasswd(await core.fs.readFile('/etc/passwd'))
    } catch {
      return new Map()
    }
  }

  async function startSession(): Promise<Session> {
    const [stat] = await core.fs.readMany(['/proc/stat'])
    const cores = [...parseCpuStat(stat?.content ?? '').cores.keys()]
    const fs = { readMany: core.fs.readMany, readDir: core.fs.readDir }
    const [hw, users, pkexec, settings] = await Promise.all([
      discover(fs, cores),
      loadUsers(),
      findPkexec(),
      readSettings(),
    ])
    return {
      hw,
      sampler: new Sampler(fs, hw, now),
      prev: null,
      prevCounters: new Map(),
      history: newHistory(),
      growth: new Map(),
      names: new Map(),
      namesTried: new Set(),
      users,
      pkexec,
      nvidia: { at: -Infinity, gpus: [], missing: false },
      procs: [],
      settings,
      settingsAt: now(),
    }
  }

  async function getSession(): Promise<Session> {
    if (session) return session
    starting ??= startSession()
    try {
      session = await starting
    } finally {
      starting = null
    }
    return session
  }

  /** `.desktop` names of apps seen for the first time, in one batched read. */
  async function resolveNames(s: Session, procs: readonly ProcEntry[]): Promise<void> {
    const ids = new Set<string>()
    for (const p of procs) {
      if (p.group.kind === 'app' && !s.namesTried.has(p.group.key)) ids.add(p.group.id)
    }
    if (ids.size === 0) return
    let home = ''
    try {
      home = core.fs.homedir()
    } catch {
      home = ''
    }
    const wanted = [...ids].map((id) => ({ id, paths: desktopCandidates(id, home) }))
    const entries = await core.fs
      .readMany(
        wanted.flatMap((w) => w.paths),
        { maxBytes: 16 * 1024 }
      )
      .catch(() => [])
    const content = new Map(entries.map((e) => [e.path, e.content]))
    for (const w of wanted) {
      s.namesTried.add(`app:${w.id}`)
      for (const p of w.paths) {
        const text = content.get(p)
        const name = text ? parseDesktopName(text, core.i18n.locale || 'en') : null
        if (name) {
          s.names.set(`app:${w.id}`, name)
          break
        }
      }
    }
  }

  /** NVIDIA through `nvidia-smi`: only when present and awake, at most every 2 s. */
  async function nvidiaGpus(s: Session): Promise<GpuSample[]> {
    const nv = s.hw.nvidia
    if (!nv || s.nvidia.missing) return []
    if (now() - s.nvidia.at < NVIDIA_EVERY_MS) return s.nvidia.gpus
    s.nvidia.at = now()
    if (nv.runtimeStatus) {
      const [st] = await core.fs.readMany([nv.runtimeStatus]).catch(() => [])
      // A laptop's sleeping dGPU stays asleep: nvidia-smi would wake it.
      if (st?.content?.trim() === 'suspended') {
        s.nvidia.gpus = []
        return []
      }
    }
    const r = await run('nvidia-smi', NVIDIA_SMI_ARGS, LIMIT.nvidia)
    if (!r.ok) {
      s.nvidia.missing = true
      s.nvidia.gpus = []
    } else {
      s.nvidia.gpus = r.code === 0 ? parseNvidiaSmi(r.stdout) : []
    }
    return s.nvidia.gpus
  }

  function rowContext(s: Session): RowContext {
    return {
      selfPid: env.selfPid,
      selfUid: env.selfUid,
      pkexec: s.pkexec,
      users: s.users,
      names: s.names,
      showKernelThreads: s.settings.showKernelThreads,
    }
  }

  async function build(
    s: Session,
    prev: RawSample,
    raw: RawSample,
    p: SnapshotPayload
  ): Promise<View> {
    const seconds = Math.max(0, (raw.at - prev.at) / 1000)
    const coreCount = raw.cpu.cores.size || 1
    const ticksPerCore = counterDelta(prev.cpu.all.total, raw.cpu.all.total) / coreCount
    const counters = new Map<number, ProcCounters>()
    for (const r of raw.procs) {
      counters.set(r.stat.pid, {
        pid: r.stat.pid,
        startTime: r.stat.startTime,
        cpuTicks: r.stat.cpuTicks,
        io: r.io,
      })
    }
    const rates = procRates(s.prevCounters, counters, ticksPerCore, seconds)
    s.prevCounters = counters
    const pageSize = s.sampler.pageSize
    const procs: ProcEntry[] = raw.procs.map((r) => {
      const rate = rates.get(r.stat.pid)
      return {
        pid: r.stat.pid,
        startTime: r.stat.startTime,
        comm: r.stat.comm,
        ppid: r.stat.ppid,
        pgid: r.stat.pgid,
        sid: r.stat.sid,
        state: r.stat.state,
        uid: r.identity.uid,
        argv: r.identity.argv,
        group: r.identity.group,
        cpuPct: rate?.cpuPct ?? 0,
        rssBytes: r.stat.rssPages * pageSize,
        ioBps: rate?.ioBps ?? null,
      }
    })
    s.procs = procs
    await resolveNames(s, procs)

    // RSS growth per group over the last few samples (memory culprit).
    const rss = new Map<string, number>()
    for (const pr of procs) rss.set(pr.group.key, (rss.get(pr.group.key) ?? 0) + pr.rssBytes)
    const growth = new Map<string, number>()
    for (const [key, bytes] of rss) {
      let ring = s.growth.get(key)
      if (!ring) {
        ring = new Ring(GROWTH_WINDOW)
        s.growth.set(key, ring)
      }
      ring.push(bytes)
      const v = ring.values()
      growth.set(key, Math.max(0, (v[v.length - 1] ?? 0) - (v[0] ?? 0)))
    }
    for (const key of s.growth.keys()) if (!rss.has(key)) s.growth.delete(key)

    const ctx = rowContext(s)
    const total = cpuPct(prev.cpu.all, raw.cpu.all)
    const swap = swapRates(prev.vm, raw.vm, seconds, pageSize)
    const disks = diskRates(prev.disks, raw.disks, seconds)
    const nets = netRates(prev.nets, raw.nets, seconds)
    const clocks = raw.clocksMhz
    const mhz = clocks.length ? Math.round(clocks.reduce((a, b) => a + b, 0) / clocks.length) : null
    const amdTemp = raw.sensors.find((x) => x.chip === 'amdgpu')?.celsius ?? null
    const gpus = [
      ...raw.amdGpus.map((g, i) => (i === 0 ? { ...g, celsius: amdTemp } : g)),
      ...(await nvidiaGpus(s)),
    ]
    const verdict = verdictOf({
      pressure: raw.pressure,
      cpuPct: total,
      mem: raw.mem,
      swapInBps: swap.inBps,
      disks,
      apps: groupStats(procs, ctx, growth),
      sensors: raw.sensors,
      cpuMhz: mhz,
      cpuMaxMhz: s.hw.maxMhz,
    })

    const memTotal = raw.mem.totalKb * 1024
    const memUsed = Math.max(0, memTotal - raw.mem.availableKb * 1024)
    const h = s.history
    h.cpu.push(total)
    h.memory.push(memTotal > 0 ? Math.round((memUsed / memTotal) * 1000) / 10 : null)
    h.diskRead.push(disks.reduce((a, d) => a + d.readBps, 0))
    h.diskWrite.push(disks.reduce((a, d) => a + d.writeBps, 0))
    h.netRx.push(nets.reduce((a, n) => a + n.rxBps, 0))
    h.netTx.push(nets.reduce((a, n) => a + n.txBps, 0))
    const busy = gpus.map((g) => g.busyPct).filter((x): x is number => x !== null)
    h.gpu.push(busy.length ? Math.max(...busy) : null)
    h.battery.push(raw.batteries[0]?.percent ?? null)

    const groupByApp = typeof p.groupByApp === 'boolean' ? p.groupByApp : s.settings.groupByApp
    const sort: SortKey = SORTS.includes(p.sort as SortKey) ? (p.sort as SortKey) : 'memory'
    const opts = {
      query: typeof p.query === 'string' ? p.query.slice(0, 200) : '',
      sort,
      expanded: new Set(
        Array.isArray(p.expanded) ? p.expanded.filter((k) => typeof k === 'string') : []
      ),
      pinnedKey: verdict.level !== 'calm' ? (verdict.culprit?.key ?? null) : null,
    }
    return {
      at: raw.at,
      ready: true,
      verdict,
      meters: {
        cpu: {
          pct: total,
          cores: coreRates(prev.cpu, raw.cpu),
          load: raw.load,
          mhz,
          maxMhz: s.hw.maxMhz,
        },
        memory: {
          totalBytes: memTotal,
          usedBytes: memUsed,
          swapTotalBytes: raw.mem.swapTotalKb * 1024,
          swapUsedBytes: Math.max(0, (raw.mem.swapTotalKb - raw.mem.swapFreeKb) * 1024),
          swapInBps: swap.inBps,
          swapOutBps: swap.outBps,
        },
        disks,
        nets,
        sensors: raw.sensors,
        gpus,
        batteries: raw.batteries,
      },
      history: {
        cpu: h.cpu.values(),
        memory: h.memory.values(),
        diskRead: h.diskRead.values(),
        diskWrite: h.diskWrite.values(),
        netRx: h.netRx.values(),
        netTx: h.netTx.values(),
        gpu: h.gpu.values(),
        battery: h.battery.values(),
      },
      groupByApp,
      sort,
      apps: groupByApp ? buildApps(procs, ctx, opts) : [],
      procs: groupByApp ? [] : buildProcs(procs, ctx, opts),
      processCount: procs.length,
      temperatureUnit: s.settings.temperatureUnit,
      intervalMs: s.settings.intervalMs,
      detailedView: s.settings.detailedView,
      psi: raw.pressure.cpu !== null || raw.pressure.memory !== null,
    }
  }

  // ── Tool ────────────────────────────────────────────────────────────────────

  core.ipc.handle('start', async (): Promise<{ ok: true }> => {
    session = null
    await getSession()
    return { ok: true }
  })

  core.ipc.handle('snapshot', async (payload: unknown): Promise<View> => {
    const s = await getSession()
    if (now() - s.settingsAt > SETTINGS_TTL_MS) {
      s.settings = await readSettings()
      s.settingsAt = now()
    }
    let raw = await s.sampler.sample()
    if (!s.prev || raw.at - s.prev.at > STALE_MS) {
      // First sample, or the view was paused: take a baseline so the rates are real.
      s.prev = raw
      s.prevCounters = new Map(
        raw.procs.map((r) => [
          r.stat.pid,
          { pid: r.stat.pid, startTime: r.stat.startTime, cpuTicks: r.stat.cpuTicks, io: r.io },
        ])
      )
      if (warmupMs > 0) await sleep(warmupMs)
      raw = await s.sampler.sample()
    }
    const prev = s.prev
    s.prev = raw
    return build(s, prev, raw, (payload ?? {}) as SnapshotPayload)
  })

  /** The tool closed or hid: drop every sample and cache. */
  core.ipc.handle('stop', async (): Promise<{ ok: true }> => {
    session = null
    return { ok: true }
  })

  function limitOf(plan: StopPlan): number {
    if (plan.elevated) return LIMIT.elevated
    if (plan.target.type === 'container') return LIMIT.container
    if (plan.target.type === 'unit') return LIMIT.unit
    return LIMIT.kill
  }

  core.ipc.handle('stopProcess', async (payload: unknown): Promise<StopResult> => {
    const p = (payload ?? {}) as Partial<StopProcessPayload>
    const target = p.target
    const force = p.force === true
    const s = session
    if (!s || !target) return { outcome: 'gone' }

    if (target.kind === 'process') {
      const pid = Number(target.pid)
      const entry = s.procs.find((x) => x.pid === pid)
      if (!Number.isInteger(pid) || !entry) return { outcome: 'gone' }
      if (target.startTime !== undefined && target.startTime !== entry.startTime) {
        return { outcome: 'gone' }
      }
      // The list may be a second old: never signal a PID that was recycled since.
      const [st] = await core.fs.readMany([`/proc/${pid}/stat`]).catch(() => [])
      const current = st?.content ? parseProcStat(st.content) : null
      if (!current || current.startTime !== entry.startTime) return { outcome: 'gone' }
    } else if (typeof target.key !== 'string') {
      return { outcome: 'gone' }
    }

    const decision = stopDecision(
      s.procs,
      rowContext(s),
      target.kind === 'process'
        ? { kind: 'process', pid: Number(target.pid) }
        : { kind: 'group', key: target.key },
      force
    )
    if (!decision) return { outcome: 'blocked' }
    if (!decision.ok) return { outcome: 'blocked', reason: decision.reason }
    const plan = decision.plan
    const display = plan.display
    core.logger.info(`system-monitor: ${display}`)
    const res = plan.elevated
      ? await elevated(plan.command, limitOf(plan))
      : await run(plan.command.cmd, plan.command.args, limitOf(plan))
    if (!res.ok) return { outcome: 'missing', display, missing: res.missing }
    if (res.code === 0) return { outcome: 'stopped', display }
    const text = `${res.stderr}\n${res.stdout}`
    if (/no such process/i.test(text)) return { outcome: 'gone', display }
    if (res.code === 124) return { outcome: 'failed', display, message: 'timeout' }
    if (plan.elevated && res.code === 126) return { outcome: 'cancelled', display }
    if (
      /not permitted|permission denied|access denied|not authorized|interactive authentication/i.test(
        text
      ) ||
      (plan.elevated && res.code === 127)
    ) {
      return { outcome: 'permission', display }
    }
    return { outcome: 'failed', display, message: text.trim().slice(0, 300) || `exit ${res.code}` }
  })

  // ── Glance and omnibar ──────────────────────────────────────────────────────

  /** One read of five small files: never samples, never scans processes. */
  async function glance(): Promise<EvalItem[]> {
    if (!(await setting('showGlance', true))) return []
    const entries = await core.fs.readMany(GLANCE_PATHS).catch(() => [])
    const text = new Map(entries.map((e) => [e.path, e.content]))
    const load = parseLoadavg(text.get('/proc/loadavg') ?? null)
    const mem = parseMeminfo(text.get('/proc/meminfo') ?? '')
    const levels: Array<[Resource, number, Level]> = (['memory', 'io', 'cpu'] as const).map((r) => {
      const pct = parsePsi(text.get(`/proc/pressure/${r}`) ?? null)?.some.avg10 ?? 0
      return [r, pct, levelOf(r, pct)]
    })
    const hot = levels.find(([, , l]) => l === 'bottleneck')
    const base = { id: EXT_ID, icon: 'chip', subtitle: t('glance.subtitle') }
    if (hot) {
      return [{ ...base, title: t(`glance.${hot[0]}`, { pct: Math.round(hot[1]) }) }]
    }
    if (!load || mem.totalKb <= 0) return []
    const used = Math.max(0, mem.totalKb - mem.availableKb) * 1024
    return [
      {
        ...base,
        title: t('glance.normal', {
          load: load[0].toFixed(2),
          used: gib(used),
          total: gib(mem.totalKb * 1024),
        }),
      },
    ]
  }

  core.ipc.handle(
    'eval',
    async (payload: unknown): Promise<{ items: EvalItem[] }> => {
      const p = (payload ?? {}) as EvalPayload
      if (p.glance) return { items: await glance() }
      if (!matchesKeyword(String(p.text ?? ''))) return { items: [] }
      return {
        items: [
          {
            id: EXT_ID,
            title: t('provider.title'),
            subtitle: t('provider.subtitle'),
            icon: 'chip',
            execute: { channel: 'open', payload: {} },
          },
        ],
      }
    },
    { expose: 'public' }
  )

  core.ipc.handle('open', async (): Promise<{ toolId: string }> => ({ toolId: EXT_ID }), {
    expose: 'public',
  })
}

export function register(core: CoreContext): void {
  createSystemMonitor(core, {
    selfPid: process.pid,
    selfUid: typeof process.getuid === 'function' ? process.getuid() : -1,
  })
}
