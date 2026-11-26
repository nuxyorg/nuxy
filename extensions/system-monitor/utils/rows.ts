import {
  maskCommandLine,
  planStop,
  procTable,
  protectedReason,
  type BlockReason,
  type ProcInfo,
  type StopContext,
  type StopDecision,
} from '../../shared/process.ts'
import type { AppRow, Category, GroupRef, ProcEntry, ProcRow, SortKey } from '../types.ts'
import type { GroupStat } from './verdict.ts'
import { prettyAppName } from './group.ts'

export interface RowContext {
  selfPid: number
  selfUid: number
  /** Absolute path of `pkexec`, or null. */
  pkexec: string | null
  users: ReadonlyMap<number, string>
  /** Display names by group key (from `.desktop` files). */
  names: ReadonlyMap<string, string>
  showKernelThreads: boolean
}

export interface RowOptions {
  query: string
  sort: SortKey
  expanded: ReadonlySet<string>
  /** The verdict's culprit, marked (not moved: rows keep their place) while the verdict lasts. */
  pinnedKey: string | null
}

/** Rows sent per view: the list scrolls, but nobody reads past this. */
export const MAX_ROWS = 200

export function displayName(ref: GroupRef, names: ReadonlyMap<string, string>): string {
  const known = names.get(ref.key)
  if (known) return known
  if (ref.kind === 'app' || ref.kind === 'service') return prettyAppName(ref.id)
  return ref.id
}

const RANK: Record<Category, number> = { apps: 0, background: 1, system: 2 }

/**
 * Section of a group: desktop apps; else system when the group is part of the OS or the session,
 * or has a process of another user (containers excepted: their UIDs are the image's); else the
 * user's own background work (user services, terminal processes, containers).
 */
export function categoryOf(
  ref: GroupRef,
  ownerIds: Iterable<number | null>,
  selfUid: number
): Category {
  if (ref.kind === 'app') return 'apps'
  if (ref.system) return 'system'
  if (ref.kind === 'container') return 'background'
  for (const uid of ownerIds) if (uid !== selfUid) return 'system'
  return 'background'
}

function stopContext(procs: readonly ProcEntry[], ctx: RowContext): StopContext {
  const infos: ProcInfo[] = procs.map((p) => ({
    pid: p.pid,
    ppid: p.ppid,
    pgid: p.pgid,
    sid: p.sid,
    uid: p.uid ?? -1,
    name: p.comm,
    argv: p.argv,
  }))
  return { table: procTable(infos), selfPid: ctx.selfPid, selfUid: ctx.selfUid, pkexec: ctx.pkexec }
}

export function planProcStop(pid: number, force: boolean, sc: StopContext): StopDecision {
  return planStop({ pid, unit: null, container: null, force }, sc)
}

/**
 * How an app is stopped as a whole: its container (`docker stop`), its systemd scope or
 * service (`systemctl --user stop`), or its only process. Null when it has none of these:
 * processes grouped by executable are unrelated, so they are stopped one by one.
 * Refused when any member is protected (Nuxy's own scope, the session).
 */
export function planGroupStop(
  ref: GroupRef,
  members: readonly ProcEntry[],
  force: boolean,
  sc: StopContext
): StopDecision | null {
  if (ref.kind === 'kernel') return { ok: false, reason: 'kernel' }
  for (const m of members) {
    const reason = protectedReason(m.pid, sc)
    if (reason) return { ok: false, reason }
  }
  if (ref.container) {
    return planStop({ pid: null, unit: null, container: ref.container, force }, sc)
  }
  if (ref.unit && members.length > 0) {
    return planStop({ pid: members[0].pid, unit: ref.unit, container: null, force }, sc)
  }
  if (members.length === 1) return planProcStop(members[0].pid, force, sc)
  return null
}

function stopFields(
  plain: StopDecision | null,
  forced: StopDecision | null
): { stop: string | null; forceStop: string | null; blocked: BlockReason | null } {
  return {
    stop: plain?.ok ? plain.plan.display : null,
    forceStop: forced?.ok ? forced.plan.display : null,
    blocked: plain && !plain.ok ? plain.reason : null,
  }
}

function commandLineOf(p: ProcEntry): string {
  if (p.argv && p.argv.length > 0) return maskCommandLine(p.argv)
  return `[${p.comm}]`
}

function procRow(p: ProcEntry, ctx: RowContext, sc: StopContext, category: Category): ProcRow {
  return {
    key: `p:${p.pid}`,
    pid: p.pid,
    name: p.comm,
    user: p.uid === null ? null : (ctx.users.get(p.uid) ?? String(p.uid)),
    cpuPct: p.cpuPct,
    rssBytes: p.rssBytes,
    ioBps: p.ioBps,
    commandLine: commandLineOf(p),
    ...stopFields(planProcStop(p.pid, false, sc), planProcStop(p.pid, true, sc)),
    category,
  }
}

type Sortable = {
  cpuPct: number
  rssBytes: number
  ioBps: number | null
  name: string
  category: Category
}

/** Section first, so a row only moves within its section; then the sort key. */
function compare(sort: SortKey): (a: Sortable, b: Sortable) => number {
  const value = (x: Sortable) =>
    sort === 'cpu' ? x.cpuPct : sort === 'memory' ? x.rssBytes : (x.ioBps ?? -1)
  return (a, b) =>
    RANK[a.category] - RANK[b.category] || value(b) - value(a) || a.name.localeCompare(b.name)
}

function visible(procs: readonly ProcEntry[], ctx: RowContext): ProcEntry[] {
  return ctx.showKernelThreads ? [...procs] : procs.filter((p) => p.group.kind !== 'kernel')
}

function matchesProc(p: ProcEntry, q: string): boolean {
  return p.comm.toLowerCase().includes(q) || (p.argv?.join(' ').toLowerCase().includes(q) ?? false)
}

interface Group {
  ref: GroupRef
  members: ProcEntry[]
}

function groupsOf(procs: readonly ProcEntry[]): Group[] {
  const byKey = new Map<string, Group>()
  for (const p of procs) {
    let g = byKey.get(p.group.key)
    if (!g) {
      g = { ref: p.group, members: [] }
      byKey.set(p.group.key, g)
    }
    g.members.push(p)
  }
  return [...byKey.values()]
}

function sumIo(members: readonly ProcEntry[]): number | null {
  let seen = false
  let sum = 0
  for (const m of members) {
    if (m.ioBps === null) continue
    seen = true
    sum += m.ioBps
  }
  return seen ? sum : null
}

const sum = (members: readonly ProcEntry[], f: (p: ProcEntry) => number) =>
  members.reduce((acc, m) => acc + f(m), 0)
const round1 = (n: number) => Math.round(n * 10) / 10

/** The app list: one row per group, its processes listed when expanded. */
export function buildApps(
  procs: readonly ProcEntry[],
  ctx: RowContext,
  opts: RowOptions
): AppRow[] {
  const sc = stopContext(procs, ctx)
  const q = opts.query.trim().toLowerCase()
  const order = compare(opts.sort)
  const rows: AppRow[] = []
  for (const g of groupsOf(visible(procs, ctx))) {
    const name = displayName(g.ref, ctx.names)
    const nameMatches = !q || name.toLowerCase().includes(q) || g.ref.id.toLowerCase().includes(q)
    const shown = nameMatches ? g.members : g.members.filter((p) => matchesProc(p, q))
    if (shown.length === 0) continue
    const expanded = opts.expanded.has(g.ref.key)
    const category = categoryOf(
      g.ref,
      g.members.map((m) => m.uid),
      ctx.selfUid
    )
    rows.push({
      key: g.ref.key,
      kind: g.ref.kind,
      name,
      cpuPct: round1(sum(g.members, (m) => m.cpuPct)),
      rssBytes: sum(g.members, (m) => m.rssBytes),
      ioBps: sumIo(g.members),
      count: g.members.length,
      pids: g.members.map((m) => m.pid).sort((a, b) => a - b),
      unit: g.ref.container ? g.ref.container.name : (g.ref.unit?.name ?? null),
      ...stopFields(
        planGroupStop(g.ref, g.members, false, sc),
        planGroupStop(g.ref, g.members, true, sc)
      ),
      category,
      pinned: g.ref.key === opts.pinnedKey,
      expanded,
      children: expanded
        ? shown
            .map((p) => procRow(p, ctx, sc, category))
            .sort((a, b) => order(a, b))
            .slice(0, MAX_ROWS)
        : [],
    })
  }
  rows.sort(order)
  return rows.slice(0, MAX_ROWS)
}

/** The flat process list. */
export function buildProcs(
  procs: readonly ProcEntry[],
  ctx: RowContext,
  opts: RowOptions
): ProcRow[] {
  const sc = stopContext(procs, ctx)
  const q = opts.query.trim().toLowerCase()
  const shown = visible(procs, ctx).filter(
    (p) => !q || matchesProc(p, q) || displayName(p.group, ctx.names).toLowerCase().includes(q)
  )
  // Sort before building rows: stop plans for 200 rows, not for every process.
  const order = compare(opts.sort)
  const top = shown
    .map((p) => ({
      p,
      name: p.comm,
      cpuPct: p.cpuPct,
      rssBytes: p.rssBytes,
      ioBps: p.ioBps,
      category: categoryOf(p.group, [p.uid], ctx.selfUid),
    }))
    .sort(order)
    .slice(0, MAX_ROWS)
  return top.map(({ p, category }) => procRow(p, ctx, sc, category))
}

/** Per-group totals for the verdict (kernel threads included: `kswapd` can be the answer). */
export function groupStats(
  procs: readonly ProcEntry[],
  ctx: RowContext,
  growth: ReadonlyMap<string, number>
): GroupStat[] {
  return groupsOf(procs).map((g) => ({
    key: g.ref.key,
    name: displayName(g.ref, ctx.names),
    cpuPct: round1(sum(g.members, (m) => m.cpuPct)),
    rssBytes: sum(g.members, (m) => m.rssBytes),
    ioBps: sumIo(g.members),
    count: g.members.length,
    growthBytes: growth.get(g.ref.key) ?? 0,
    waiting: g.members.filter((m) => m.state === 'D').length,
  }))
}

/** Stop plan for one row, for `stopProcess`. */
export function stopDecision(
  procs: readonly ProcEntry[],
  ctx: RowContext,
  target: { kind: 'group'; key: string } | { kind: 'process'; pid: number },
  force: boolean
): StopDecision | null {
  const sc = stopContext(procs, ctx)
  if (target.kind === 'process') return planProcStop(target.pid, force, sc)
  const g = groupsOf(procs).find((x) => x.ref.key === target.key)
  return g ? planGroupStop(g.ref, g.members, force, sc) : null
}
