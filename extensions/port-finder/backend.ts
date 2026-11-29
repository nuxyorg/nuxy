import type { CoreContext } from '@nuxyorg/extension-sdk'
import { PKEXEC_CANDIDATES, planStop, type StopCommand, type StopPlan } from '../shared/process.ts'
import { runElevated, unwrapPkexec } from '../shared/elevated.ts'
import type {
  Details,
  DetailsPayload,
  EvalItem,
  EvalPayload,
  ListPayload,
  ListResult,
  Missing,
  Row,
  StopPayload,
  StopResult,
  WhoListensResult,
} from './types.ts'
import { parseSs, countEstablished } from './utils/parse-ss.ts'
import { PS_ARGS, parseCmdline, parsePasswd, parsePs } from './utils/parse-ps.ts'
import { parseDockerPs, parsePodmanPs } from './utils/containers.ts'
import { parseQuery, portFromEvalText } from './utils/query.ts'
import { nextFreePort } from './utils/free-port.ts'
import { formatDuration } from './utils/format.ts'
import {
  buildRows,
  filterRows,
  needsContainers,
  stopContextOf,
  stopRequestOf,
  type RowContext,
  type Snapshot,
} from './utils/rows.ts'

export const EXT_ID = 'com.nuxy.port-finder'

/** Which package provides each program, for the "required: X" row. */
const PACKAGES: Record<string, string> = {
  ss: 'iproute2',
  ps: 'procps-ng',
  kill: 'procps-ng',
  readlink: 'coreutils',
  timeout: 'coreutils',
  systemctl: 'systemd',
  docker: 'docker',
  podman: 'podman',
  pkexec: 'polkit',
}

/** `core.shell.exec` has no time limit: every command runs under `timeout`, in seconds. */
const LIMIT = {
  read: 5,
  kill: 5,
  container: 40,
  unit: 60,
  /** pkexec waits for the password dialog. */
  elevated: 120,
}

/** How long the provider and `whoListens` reuse one socket listing. */
const CACHE_MS = 1000
/** Poll interval while waiting for a signalled process to exit. */
const POLL_MS = 100
/** Pause before checking whether a supervisor took the port again. */
const SETTLE_MS = 300

const DEFAULTS = { refreshMs: 2000, stopGracePeriod: 3000 }

export interface PortFinderEnv {
  /** Nuxy's own PID: the worker shares the main process. */
  selfPid: number
  selfUid: number
}

type Run =
  | { ok: true; code: number; stdout: string; stderr: string }
  | { ok: false; missing: Missing }

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

function missing(program: string): Missing {
  const name = program.slice(program.lastIndexOf('/') + 1)
  return { program: name, pkg: PACKAGES[name] ?? name }
}

export function createPortFinder(core: CoreContext, env: PortFinderEnv): void {
  core.registry.registerTool({ name: 'port-finder' })
  core.registry.registerProvider({ name: 'port-finder' })

  /** `pkexec <program> …` through `core.elevate`: no password while an admin session is open. */
  async function elevated(command: StopCommand, secs: number): Promise<Run> {
    const { cmd, args } = unwrapPkexec(command)
    const res = await runElevated(core, cmd, args, secs)
    return res.ok ? res : { ok: false, missing: missing(res.missing) }
  }

  async function run(cmd: string, args: string[], secs: number): Promise<Run> {
    try {
      const res = await core.shell.exec('timeout', ['-k', '2', String(secs), cmd, ...args], {
        maxBuffer: 8 * 1024 * 1024,
      })
      const stderr = res.stderr ?? ''
      // timeout exits 127 when it cannot find the program.
      if (res.code === 127 && /failed to run command|No such file/i.test(stderr)) {
        return { ok: false, missing: missing(cmd) }
      }
      return { ok: true, code: res.code, stdout: res.stdout ?? '', stderr }
    } catch (err) {
      core.logger.warn(`port-finder: timeout unavailable: ${String(err)}`)
      return { ok: false, missing: missing('timeout') }
    }
  }

  async function setting<T>(key: string, fallback: T): Promise<T> {
    try {
      const v = await core.settings.read<unknown>(key)
      if (v === null || v === undefined) return fallback
      if (typeof fallback === 'number') {
        const n = Number(v)
        return (Number.isFinite(n) ? n : fallback) as T
      }
      return v as T
    } catch {
      return fallback
    }
  }

  let users: Map<number, string> | null = null
  async function loadUsers(): Promise<Map<number, string>> {
    if (users) return users
    try {
      users = parsePasswd(await core.fs.readFile('/etc/passwd'))
    } catch {
      users = new Map()
    }
    return users
  }

  let pkexec: string | null | undefined
  async function findPkexec(): Promise<string | null> {
    if (pkexec !== undefined) return pkexec
    pkexec = null
    for (const p of PKEXEC_CANDIDATES) {
      if (await core.fs.fileExists(p).catch(() => false)) {
        pkexec = p
        break
      }
    }
    return pkexec
  }

  async function readOrNull(path: string): Promise<string | null> {
    try {
      return await core.fs.readFile(path)
    } catch {
      return null
    }
  }

  async function rowContext(): Promise<RowContext> {
    return {
      selfPid: env.selfPid,
      selfUid: env.selfUid,
      pkexec: await findPkexec(),
      groupByProcess: await setting('groupByProcess', true),
    }
  }

  /** One refresh: `ss`, `ps`, a few `/proc` reads, and `docker ps` only when needed. */
  async function snapshot(): Promise<{ snap: Snapshot; missing: Missing[] }> {
    const miss: Missing[] = []
    const [ssRes, psRes, userMap] = await Promise.all([
      run('ss', ['-Htulnpe'], LIMIT.read),
      run('ps', PS_ARGS, LIMIT.read),
      loadUsers(),
    ])
    if (!ssRes.ok) miss.push(ssRes.missing)
    if (!psRes.ok) miss.push(psRes.missing)
    const sockets = ssRes.ok ? parseSs(ssRes.stdout) : []
    const ps = psRes.ok ? parsePs(psRes.stdout) : []

    // Command lines of socket owners and their ancestors (package managers run as `node`).
    const byPid = new Map(ps.map((p) => [p.pid, p]))
    const want = new Set<number>()
    for (const s of sockets) {
      for (const o of s.owners) {
        let cur = byPid.get(o.pid)
        want.add(o.pid)
        for (let i = 0; cur && cur.ppid > 1 && i < 32; i++) {
          want.add(cur.ppid)
          cur = byPid.get(cur.ppid)
        }
      }
    }
    const cmdlines = new Map<number, string[] | null>()
    await Promise.all(
      [...want].map(async (pid) => {
        const raw = await readOrNull(`/proc/${pid}/cmdline`)
        cmdlines.set(pid, raw === null ? null : parseCmdline(raw))
      })
    )
    const cgroups = new Map<number, string>()
    await Promise.all(
      sockets
        .filter((s) => s.cgroup === null && s.owners.length > 0)
        .map(async (s) => {
          const pid = s.owners[0].pid
          const raw = await readOrNull(`/proc/${pid}/cgroup`)
          if (raw) cgroups.set(pid, raw)
        })
    )

    const need = needsContainers(sockets, ps)
    const containers = []
    if (need.docker) {
      const r = await run('docker', ['ps', '--format', '{{json .}}'], LIMIT.read)
      if (r.ok && r.code === 0) containers.push(...parseDockerPs(r.stdout))
    }
    if (need.podman) {
      const r = await run('podman', ['ps', '--format', 'json'], LIMIT.read)
      if (r.ok && r.code === 0) containers.push(...parsePodmanPs(r.stdout))
    }
    return { snap: { sockets, ps, cmdlines, users: userMap, containers, cgroups }, missing: miss }
  }

  let cache: { at: number; rows: Row[] } | null = null
  async function cachedRows(): Promise<Row[]> {
    if (cache && Date.now() - cache.at < CACHE_MS) return cache.rows
    const { snap } = await snapshot()
    const rows = buildRows(snap, { ...(await rowContext()), groupByProcess: true })
    cache = { at: Date.now(), rows }
    return rows
  }

  // ── Tool ────────────────────────────────────────────────────────────────────

  core.ipc.handle('list', async (payload: unknown): Promise<ListResult> => {
    const query = String((payload as ListPayload | null)?.query ?? '')
    const filter = parseQuery(query)
    const [{ snap, missing: miss }, ctx, showUdp, refreshMs] = await Promise.all([
      snapshot(),
      rowContext(),
      setting('showUdp', false),
      setting('refreshMs', DEFAULTS.refreshMs),
    ])
    const rows = buildRows(snap, ctx)
    const free =
      filter.type === 'free'
        ? nextFreePort(
            new Set(snap.sockets.filter((s) => s.proto === 'tcp').map((s) => s.port)),
            filter.from
          )
        : null
    return {
      filter,
      rows: filterRows(rows, filter, { showUdp: showUdp === true }),
      free,
      missing: miss,
      refreshMs,
    }
  })

  async function cwdOf(pid: number): Promise<string | null> {
    if (!Number.isInteger(pid) || pid <= 0) return null
    const r = await run('readlink', [`/proc/${pid}/cwd`], LIMIT.read)
    const cwd = r.ok && r.code === 0 ? r.stdout.trim() : ''
    return cwd || null
  }

  core.ipc.handle('details', async (payload: unknown): Promise<Details> => {
    const p = (payload ?? {}) as Partial<DetailsPayload>
    const pid = Number(p.pid)
    const ports = Array.isArray(p.ports) ? p.ports.filter((x) => Number.isInteger(x)) : []
    const [cwd, est] = await Promise.all([
      cwdOf(pid),
      ports.length > 0 ? run('ss', ['-Htn', 'state', 'established'], LIMIT.read) : null,
    ])
    return {
      pid,
      cwd,
      connections: est && est.ok ? countEstablished(est.stdout, ports) : 0,
    }
  })

  core.ipc.handle('openDir', async (payload: unknown): Promise<{ ok: boolean }> => {
    const cwd = await cwdOf(Number((payload as { pid?: unknown } | null)?.pid))
    if (!cwd) return { ok: false }
    await core.shell.open(cwd)
    return { ok: true }
  })

  core.ipc.handle('openPort', async (payload: unknown): Promise<{ ok: boolean }> => {
    const port = Number((payload as { port?: unknown } | null)?.port)
    if (!Number.isInteger(port) || port < 1 || port > 65535) return { ok: false }
    await core.shell.open(`http://localhost:${port}`)
    return { ok: true }
  })

  async function isGone(pid: number): Promise<boolean> {
    const stat = await readOrNull(`/proc/${pid}/stat`)
    if (stat === null) return true
    // A zombie has exited; it only waits for its parent.
    return stat.slice(stat.lastIndexOf(')') + 2, stat.lastIndexOf(')') + 3) === 'Z'
  }

  function limitOf(plan: StopPlan): number {
    if (plan.elevated) return LIMIT.elevated
    if (plan.target.type === 'container') return LIMIT.container
    if (plan.target.type === 'unit') return LIMIT.unit
    return LIMIT.kill
  }

  /** Who holds the row's ports now: the supervisor that brought it back. */
  function supervisorOf(row: Row, after: Row[], snap: Snapshot): string | null {
    const next = after.find((r) =>
      r.sockets.some((s) => row.sockets.some((o) => o.port === s.port && o.proto === s.proto))
    )
    if (!next) return null
    if (next.unit) return next.unit.name
    if (next.container) return next.container.name
    const proc = next.pid !== null ? snap.ps.find((p) => p.pid === next.pid) : undefined
    const parent = proc ? snap.ps.find((p) => p.pid === proc.ppid) : undefined
    return parent?.name ?? next.name
  }

  core.ipc.handle('stop', async (payload: unknown): Promise<StopResult> => {
    const p = (payload ?? {}) as Partial<StopPayload>
    const key = typeof p.key === 'string' ? p.key : ''
    const ctx = await rowContext()
    const { snap } = await snapshot()
    const row = buildRows(snap, ctx).find((r) => r.key === key)
    if (!row) return { outcome: 'gone' }

    const decision = planStop(
      stopRequestOf(row, p.force === true, p.elevate === true),
      stopContextOf(snap, ctx)
    )
    if (!decision.ok) return { outcome: 'blocked', reason: decision.reason }
    const plan = decision.plan
    const display = plan.display
    core.logger.info(`port-finder: ${display}`)

    const res = plan.elevated
      ? await elevated(plan.command, limitOf(plan))
      : await run(plan.command.cmd, plan.command.args, limitOf(plan))
    if (!res.ok) return { outcome: 'missing', display, missing: res.missing }
    if (res.code !== 0) {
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
      return {
        outcome: 'failed',
        display,
        message: text.trim().slice(0, 300) || `exit ${res.code}`,
      }
    }

    if (plan.signal && row.pid !== null) {
      const grace = await setting('stopGracePeriod', DEFAULTS.stopGracePeriod)
      const deadline = Date.now() + Math.max(0, grace)
      while (!(await isGone(row.pid))) {
        if (Date.now() >= deadline) return { outcome: 'still-running', display }
        await sleep(POLL_MS)
      }
    }

    await sleep(SETTLE_MS)
    cache = null
    const { snap: after } = await snapshot()
    const rows = buildRows(after, ctx)
    const by = supervisorOf(row, rows, after)
    if (by !== null) return { outcome: 'still-listening', display, by }
    return { outcome: 'stopped', display }
  })

  // ── Omnibar provider and callable ───────────────────────────────────────────

  const t = (key: string, vars?: Record<string, string | number>) => core.i18n.t(key, vars)

  core.ipc.handle(
    'eval',
    async (payload: unknown): Promise<{ items: EvalItem[] }> => {
      const port = portFromEvalText(String((payload as EvalPayload | null)?.text ?? ''))
      if (port === null) return { items: [] }
      const query = `:${port}`
      const row = (await cachedRows()).find((r) => r.ports.includes(port))
      const base = {
        id: `${EXT_ID}:${port}`,
        icon: 'link',
        execute: { channel: 'open' as const, payload: { query } },
        openTool: EXT_ID,
        toolQuery: query,
        confidence: 0.9,
      }
      if (!row) {
        return {
          items: [
            { ...base, title: t('provider.free', { port }), subtitle: t('provider.freeHint') },
          ],
        }
      }
      const name = row.name || t('row.unknownOwner', { user: row.user ?? t('row.unknownUser') })
      const parts = [
        row.pid !== null ? t('row.pid', { pid: row.pid }) : null,
        row.process ? formatDuration(row.process.uptimeSec, t) : null,
        t(`kind.${row.kind}`),
      ].filter((x): x is string => x !== null)
      return {
        items: [
          { ...base, title: t('provider.title', { port, name }), subtitle: parts.join(' · ') },
        ],
      }
    },
    { expose: 'public' }
  )

  // Enter on a provider item opens the tool on that port. It never stops anything.
  core.ipc.handle(
    'open',
    async (payload: unknown): Promise<{ toolId: string; query: string }> => {
      const q = String((payload as { query?: unknown } | null)?.query ?? '')
      return { toolId: EXT_ID, query: q.slice(0, 64) }
    },
    { expose: 'public' }
  )

  core.ipc.handle(
    'whoListens',
    async (payload: unknown): Promise<WhoListensResult | null> => {
      const port = Number((payload as { port?: unknown } | null)?.port)
      if (!Number.isInteger(port) || port < 1 || port > 65535) return null
      const row = (await cachedRows()).find((r) => r.ports.includes(port))
      return row ? { pid: row.pid, name: row.name, kind: row.kind } : null
    },
    { expose: 'public' }
  )
}

export function register(core: CoreContext): void {
  createPortFinder(core, {
    selfPid: process.pid,
    selfUid: typeof process.getuid === 'function' ? process.getuid() : -1,
  })
}
