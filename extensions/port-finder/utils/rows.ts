import {
  maskCommandLine,
  ownerKind,
  packageManagerOf,
  planStop,
  processChain,
  procTable,
  type ProcInfo,
  type StopContext,
  type StopDecision,
  type StopRequest,
} from '../../shared/process.ts'
import type {
  ContainerInfo,
  Filter,
  ProcessView,
  PsRow,
  Row,
  Socket,
  SocketView,
  StopView,
} from '../types.ts'
import { parseCgroup, type CgroupInfo } from './parse-cgroup.ts'
import { exposureOf } from './parse-ss.ts'

/** Everything one refresh reads. */
export interface Snapshot {
  sockets: Socket[]
  ps: PsRow[]
  /** `/proc/<pid>/cmdline` of socket owners (null: unreadable). */
  cmdlines: ReadonlyMap<number, string[] | null>
  users: ReadonlyMap<number, string>
  containers: ContainerInfo[]
  /** `/proc/<pid>/cgroup` for owners whose socket line had no `cgroup:` (older `ss`). */
  cgroups: ReadonlyMap<number, string>
}

export interface RowContext {
  selfPid: number
  selfUid: number
  pkexec: string | null
  groupByProcess: boolean
}

/** Processes that forward a port for a container runtime. */
const DOCKER_PROXIES = new Set(['docker-proxy', 'dockerd', 'containerd'])
const PODMAN_PROXIES = new Set(['rootlessport', 'rootlessport-c', 'conmon', 'pasta', 'slirp4netns'])
const DOCKER_UNITS = new Set(['docker.service', 'containerd.service'])

function unitOf(s: Socket): string | null {
  return s.cgroup ? (parseCgroup(s.cgroup).unit?.name ?? null) : null
}

/** Which container runtimes to ask (`docker ps` runs only when a docker socket exists). */
export function needsContainers(
  sockets: readonly Socket[],
  ps: readonly PsRow[]
): { docker: boolean; podman: boolean } {
  let docker = false
  let podman = false
  const names = new Map(ps.map((p) => [p.pid, p.name]))
  for (const s of sockets) {
    const unit = unitOf(s)
    const ownerNames = s.owners.map((o) => names.get(o.pid) ?? o.name)
    if (ownerNames.some((n) => DOCKER_PROXIES.has(n)) || (unit && DOCKER_UNITS.has(unit))) {
      docker = true
    }
    if (
      ownerNames.some((n) => PODMAN_PROXIES.has(n)) ||
      unit === 'podman.service' ||
      (s.cgroup?.includes('/libpod-') ?? false)
    ) {
      podman = true
    }
  }
  return { docker, podman }
}

/** The lowest PID: the master of pre-forked workers sharing one socket. */
function primaryOwner(s: Socket): number | null {
  if (s.owners.length === 0) return null
  const pids = new Set(s.owners.map((o) => o.pid))
  return [...pids].sort((a, b) => a - b)[0] ?? null
}

function findContainer(
  s: Socket,
  cg: CgroupInfo,
  ownerName: string | null,
  containers: readonly ContainerInfo[]
): ContainerInfo | null {
  if (cg.containerId) {
    const byId = containers.find(
      (c) => c.id.startsWith(cg.containerId!) || cg.containerId!.startsWith(c.id)
    )
    if (byId) return byId
  }
  const viaProxy =
    s.owners.length === 0
      ? cg.unit !== null && (DOCKER_UNITS.has(cg.unit.name) || cg.unit.name === 'podman.service')
      : ownerName !== null && (DOCKER_PROXIES.has(ownerName) || PODMAN_PROXIES.has(ownerName))
  if (!viaProxy) return null
  return (
    containers.find((c) => c.ports.some((p) => p.port === s.port && p.proto === s.proto)) ?? null
  )
}

interface Group {
  key: string
  sockets: Socket[]
  pid: number | null
  morePids: Set<number>
  uid: number | null
  cg: CgroupInfo
  container: ContainerInfo | null
}

function stopView(d: StopDecision): StopView | null {
  if (!d.ok) return null
  const t = d.plan.target
  return {
    display: d.plan.display,
    elevated: d.plan.elevated,
    signal: d.plan.signal,
    via: t.type === 'group' ? t.via : null,
  }
}

function processView(
  pid: number,
  table: ReadonlyMap<number, ProcInfo>,
  ps: ReadonlyMap<number, PsRow>,
  snap: Snapshot
): ProcessView | null {
  const row = ps.get(pid)
  if (!row) return null
  const argv = snap.cmdlines.get(pid) ?? null
  return {
    pid,
    name: row.name,
    user: snap.users.get(row.uid) ?? null,
    uid: row.uid,
    commandLine: argv ? maskCommandLine(argv) : null,
    uptimeSec: row.etimes,
    cpu: row.pcpu,
    rssKb: row.rssKb,
    chain: processChain(pid, table).map((p) => ({
      pid: p.pid,
      name: packageManagerOf(p) ?? p.name,
    })),
  }
}

export function stopContextOf(snap: Snapshot, ctx: RowContext): StopContext {
  const table = procTable(
    snap.ps.map((p) => ({
      pid: p.pid,
      ppid: p.ppid,
      pgid: p.pgid,
      sid: p.sid,
      uid: p.uid,
      name: p.name,
      argv: snap.cmdlines.get(p.pid) ?? null,
    }))
  )
  return { table, selfPid: ctx.selfPid, selfUid: ctx.selfUid, pkexec: ctx.pkexec }
}

/** The stop request for a row, as `planStop` takes it. */
export function stopRequestOf(row: Row, force: boolean, elevate = false): StopRequest {
  const c = row.container
  return {
    pid: row.pid,
    uid: row.uid,
    unit: row.unit,
    container: c ? { runtime: c.runtime, id: c.id, name: c.name } : null,
    force,
    elevate,
  }
}

/** Sockets + processes → one row per owner (or per socket), with its stop plans. */
export function buildRows(snap: Snapshot, ctx: RowContext): Row[] {
  const ps = new Map(snap.ps.map((p) => [p.pid, p]))
  const stopCtx = stopContextOf(snap, ctx)
  const table = stopCtx.table

  const groups = new Map<string, Group>()
  for (const s of snap.sockets) {
    const pid = primaryOwner(s)
    const proc = pid !== null ? ps.get(pid) : undefined
    const cgroupText = s.cgroup ?? (pid !== null ? (snap.cgroups.get(pid) ?? null) : null)
    const cg = cgroupText ? parseCgroup(cgroupText) : { unit: null, containerId: null, scope: null }
    const ownerName = proc?.name ?? s.owners.find((o) => o.pid === pid)?.name ?? null
    const container = findContainer(s, cg, ownerName, snap.containers)
    const base = container
      ? `container:${container.id}`
      : pid !== null
        ? `pid:${pid}`
        : cg.unit
          ? `unit:${cg.unit.name}`
          : `socket:${s.proto}:${s.address}:${s.port}`
    const key = ctx.groupByProcess
      ? base
      : `${base}|${s.proto}:${s.address}%${s.iface ?? ''}:${s.port}`
    let g = groups.get(key)
    if (!g) {
      g = {
        key,
        sockets: [],
        pid,
        morePids: new Set(),
        uid: proc?.uid ?? s.uid,
        cg,
        container,
      }
      groups.set(key, g)
    }
    g.sockets.push(s)
    for (const o of s.owners) if (o.pid !== g.pid) g.morePids.add(o.pid)
  }

  const rows: Row[] = []
  for (const g of groups.values()) {
    const sockets: SocketView[] = g.sockets.map((s) => ({
      proto: s.proto,
      address: s.address,
      port: s.port,
      exposure: exposureOf(s.address, s.iface),
    }))
    const req = (force: boolean): StopRequest => ({
      pid: g.pid,
      uid: g.uid,
      unit: g.cg.unit,
      container: g.container
        ? { runtime: g.container.runtime, id: g.container.id, name: g.container.name }
        : null,
      force,
    })
    const term = planStop(req(false), stopCtx)
    const kill = planStop(req(true), stopCtx)
    const proc = g.pid !== null ? ps.get(g.pid) : undefined
    const ownerName = proc?.name ?? g.sockets[0].owners.find((o) => o.pid === g.pid)?.name
    rows.push({
      key: g.key,
      name: ownerName ?? g.container?.name ?? g.cg.unit?.name ?? '',
      pid: g.pid,
      morePids: [...g.morePids].sort((a, b) => a - b),
      uid: g.uid,
      user: g.uid !== null ? (snap.users.get(g.uid) ?? null) : null,
      kind: ownerKind(req(false), stopCtx),
      exposure: sockets.some((s) => s.exposure === 'network') ? 'network' : 'local',
      ports: [...new Set(sockets.map((s) => s.port))].sort((a, b) => a - b),
      sockets,
      unit: g.cg.unit,
      container: g.container,
      process: g.pid !== null ? processView(g.pid, table, ps, snap) : null,
      stop: stopView(term),
      forceStop: stopView(kill),
      blocked: term.ok ? null : term.reason,
    })
  }
  return rows.sort((a, b) => a.ports[0] - b.ports[0] || a.key.localeCompare(b.key))
}

function matchesText(r: Row, text: string): boolean {
  const hay = [
    r.name,
    r.process?.commandLine,
    r.unit?.name,
    r.container?.name,
    r.container?.image,
    r.user,
  ]
  return hay.some((h) => h?.toLowerCase().includes(text))
}

/** Narrows rows (and their sockets) to a filter. The empty list shows UDP only when enabled. */
export function filterRows(
  rows: readonly Row[],
  filter: Filter,
  opts: { showUdp: boolean }
): Row[] {
  if (filter.type === 'free' || filter.type === 'invalid') return []
  const proto = filter.proto
  const keepSocket = (s: SocketView): boolean => {
    if (proto) {
      if (s.proto !== proto) return false
    } else if (filter.type === 'all' && !opts.showUdp && s.proto === 'udp') {
      return false
    }
    if (filter.type === 'port') return s.port >= filter.from && s.port <= filter.to
    return true
  }
  const out: Row[] = []
  for (const r of rows) {
    if (filter.type === 'pid' && r.pid !== filter.pid && !r.morePids.includes(filter.pid)) continue
    if (filter.type === 'text' && !matchesText(r, filter.text)) continue
    const sockets = r.sockets.filter(keepSocket)
    if (sockets.length === 0) continue
    out.push({
      ...r,
      sockets,
      ports: [...new Set(sockets.map((s) => s.port))].sort((a, b) => a - b),
      exposure: sockets.some((s) => s.exposure === 'network') ? 'network' : 'local',
    })
  }
  return out.sort((a, b) => a.ports[0] - b.ports[0] || a.key.localeCompare(b.key))
}
