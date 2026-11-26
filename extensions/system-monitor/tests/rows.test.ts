// cspell:words contentproc
import { describe, it, expect } from 'vitest'
import { buildApps, buildProcs, groupStats, type RowContext } from '../utils/rows.ts'
import { groupOf } from '../utils/group.ts'
import type { ProcEntry } from '../types.ts'

const MB = 1024 * 1024
const USER = '0::/user.slice/user-1000.slice/user@1000.service/app.slice/'

function entry(
  pid: number,
  comm: string,
  cgroup: string,
  over: Partial<ProcEntry> = {}
): ProcEntry {
  const ppid = over.ppid ?? 1
  return {
    pid,
    startTime: pid * 10,
    comm,
    ppid,
    pgid: over.pgid ?? pid,
    sid: over.sid ?? pid,
    state: 'S',
    uid: 1000,
    argv: [comm],
    group: groupOf(cgroup, { pid, ppid, comm }),
    cpuPct: 0,
    rssBytes: 10 * MB,
    ioBps: 0,
    ...over,
  }
}

const FIREFOX = `${USER}app-gnome-firefox-1234.scope`
const PROCS: ProcEntry[] = [
  entry(1, 'systemd', '0::/init.scope', { uid: 0, ppid: 0, ioBps: null }),
  entry(2, 'kthreadd', '0::/', { uid: 0, ppid: 0, argv: [], ioBps: null }),
  entry(30, 'kworker/0:1', '0::/', { uid: 0, ppid: 2, argv: [], cpuPct: 50, ioBps: null }),
  entry(1000, 'firefox', FIREFOX, { cpuPct: 20, rssBytes: 500 * MB, pgid: 1000 }),
  entry(1001, 'Isolated Web Co', FIREFOX, {
    ppid: 1000,
    pgid: 1000,
    cpuPct: 150,
    rssBytes: 300 * MB,
    argv: ['/usr/lib/firefox/firefox', '-contentproc', '--token=abc123'],
  }),
  entry(2000, 'node', `${USER}app-ghostty-surface-transient-9.scope`, {
    cpuPct: 5,
    rssBytes: 2000 * MB,
    ioBps: 3 * MB,
    argv: ['node', 'server.js', '--api-key', 'hunter2'],
  }),
  entry(2001, 'node', `${USER}app-ghostty-surface-transient-9.scope`, { cpuPct: 1, state: 'D' }),
  entry(3000, 'qbittorrent', `${USER}qbittorrent.service`, { ioBps: 40 * MB }),
  entry(4000, 'nuxy', `${USER}app-nuxy-desktop-1.scope`, { cpuPct: 3 }),
  entry(4001, 'nuxy', `${USER}app-nuxy-desktop-1.scope`, { ppid: 4000 }),
  entry(5000, 'postgres', '0::/system.slice/docker-0123456789abcdef0123.scope', {
    uid: 999,
    ioBps: null,
  }),
]

const ctx: RowContext = {
  selfPid: 4000,
  selfUid: 1000,
  pkexec: '/usr/bin/pkexec',
  users: new Map([
    [0, 'root'],
    [1000, 'user'],
    [999, 'postgres'],
  ]),
  names: new Map([['app:firefox', 'Firefox']]),
  showKernelThreads: false,
}

const RANK = { apps: 0, background: 1, system: 2 } as const

const opts = { query: '', sort: 'cpu' as const, expanded: new Set<string>(), pinnedKey: null }

describe('buildApps', () => {
  it('groups processes by app, sums CPU and memory, sorts by CPU', () => {
    const apps = buildApps(PROCS, ctx, opts)
    expect(apps[0]).toMatchObject({
      key: 'app:firefox',
      name: 'Firefox',
      cpuPct: 170,
      rssBytes: 800 * MB,
      count: 2,
      pids: [1000, 1001],
    })
    expect(apps.map((a) => a.key)).not.toContain('kernel')
  })

  it('shows kernel threads only when asked', () => {
    const apps = buildApps(PROCS, { ...ctx, showKernelThreads: true }, opts)
    expect(apps.find((a) => a.key === 'kernel')).toMatchObject({
      kind: 'kernel',
      count: 2,
      cpuPct: 50,
      blocked: 'kernel',
      stop: null,
    })
  })

  it('sorts by memory or IO within each section', () => {
    const background = (sort: 'memory' | 'io') =>
      buildApps(PROCS, ctx, { ...opts, sort }).filter((a) => a.category === 'background')
    expect(background('memory')[0].key).toBe('exe:node')
    expect(background('io')[0].key).toBe('service:qbittorrent.service')
  })

  it('apps first, then background, then system: a row never jumps between sections', () => {
    const apps = buildApps(PROCS, ctx, { ...opts, sort: 'memory' })
    expect(apps.map((a) => [a.key, a.category])).toEqual([
      ['app:firefox', 'apps'],
      ['app:nuxy-desktop', 'apps'],
      ['exe:node', 'background'],
      ['container:0123456789ab', 'background'],
      ['service:qbittorrent.service', 'background'],
      ['exe:systemd', 'system'],
    ])
  })

  it("an executable group with another user's process is system", () => {
    const procs = [
      ...PROCS,
      entry(6000, 'node', `${USER}app-ghostty-surface-transient-9.scope`, { uid: 0 }),
    ]
    expect(buildApps(procs, ctx, opts).find((a) => a.key === 'exe:node')?.category).toBe('system')
  })

  it('IO is null when no member is visible', () => {
    const pg = buildApps(PROCS, ctx, opts).find((a) => a.kind === 'container')!
    expect(pg.ioBps).toBeNull()
  })

  it('marks the culprit without moving it', () => {
    const plain = buildApps(PROCS, ctx, opts).map((a) => a.key)
    const apps = buildApps(PROCS, ctx, { ...opts, pinnedKey: 'service:qbittorrent.service' })
    expect(apps.map((a) => a.key)).toEqual(plain)
    expect(apps.filter((a) => a.pinned).map((a) => a.key)).toEqual(['service:qbittorrent.service'])
  })

  it('filters by app name, process name or command line', () => {
    expect(buildApps(PROCS, ctx, { ...opts, query: 'fire' }).map((a) => a.key)).toEqual([
      'app:firefox',
    ])
    expect(buildApps(PROCS, ctx, { ...opts, query: 'isolated' }).map((a) => a.key)).toEqual([
      'app:firefox',
    ])
    expect(buildApps(PROCS, ctx, { ...opts, query: 'server.js' }).map((a) => a.key)).toEqual([
      'exe:node',
    ])
  })

  it('lists the processes of an expanded app, with masked command lines', () => {
    const apps = buildApps(PROCS, ctx, { ...opts, expanded: new Set(['app:firefox']) })
    const ff = apps.find((a) => a.key === 'app:firefox')!
    expect(ff.expanded).toBe(true)
    expect(ff.children.map((c) => c.pid)).toEqual([1001, 1000])
    expect(ff.children[0].commandLine).toBe('/usr/lib/firefox/firefox -contentproc --token=***')
    expect(apps.find((a) => a.key === 'exe:node')!.children).toEqual([])
  })

  it('an app scope is stopped through systemd, never with SIGKILL as a whole', () => {
    const ff = buildApps(PROCS, ctx, opts).find((a) => a.key === 'app:firefox')!
    expect(ff.stop).toBe('systemctl --user stop app-gnome-firefox-1234.scope')
    expect(ff.forceStop).toBeNull()
    expect(ff.blocked).toBeNull()
  })

  it('a user service is stopped with systemctl --user, a container with docker stop', () => {
    const apps = buildApps(PROCS, ctx, opts)
    expect(apps.find((a) => a.kind === 'service')!.stop).toBe(
      'systemctl --user stop qbittorrent.service'
    )
    const pg = apps.find((a) => a.kind === 'container')!
    expect(pg.stop).toBe('docker stop 0123456789ab')
    expect(pg.forceStop).toBe('docker kill 0123456789ab')
  })

  it("an app that contains Nuxy itself can't be stopped", () => {
    const nuxy = buildApps(PROCS, ctx, opts).find((a) => a.key === 'app:nuxy-desktop')!
    expect(nuxy.blocked).toBe('self')
    expect(nuxy.stop).toBeNull()
  })

  it('processes grouped by executable are stopped one by one, unless there is only one', () => {
    const node = buildApps(PROCS, ctx, opts).find((a) => a.key === 'exe:node')!
    expect(node.stop).toBeNull()
    expect(node.blocked).toBeNull()
    const single = buildApps(
      PROCS.filter((p) => p.pid !== 2001),
      ctx,
      opts
    ).find((a) => a.key === 'exe:node')!
    expect(single.stop).toBe('kill -TERM -- -2000')
    expect(single.forceStop).toBe('kill -KILL -- -2000')
  })
})

describe('buildProcs', () => {
  it('lists processes flat, without kernel threads, sorted', () => {
    const procs = buildProcs(PROCS, ctx, opts)
    expect(procs[0]).toMatchObject({ pid: 1001, name: 'Isolated Web Co', user: 'user' })
    expect(procs.some((p) => p.pid === 30)).toBe(false)
  })

  it('flat processes are sectioned too: apps, background, system', () => {
    const procs = buildProcs(PROCS, ctx, opts)
    const byPid = new Map(procs.map((p) => [p.pid, p.category]))
    expect(byPid.get(1001)).toBe('apps')
    expect(byPid.get(2000)).toBe('background')
    expect(byPid.get(1)).toBe('system')
    const order = procs.map((p) => p.category)
    expect(order).toEqual([...order].sort((a, b) => RANK[a] - RANK[b]))
  })

  it('every process row carries its stop plan or why not', () => {
    const procs = buildProcs(PROCS, { ...ctx, showKernelThreads: true }, opts)
    const byPid = new Map(procs.map((p) => [p.pid, p]))
    expect(byPid.get(1)!.blocked).toBe('init')
    expect(byPid.get(30)!.blocked).toBe('kernel')
    expect(byPid.get(4000)!.blocked).toBe('self')
    expect(byPid.get(1001)!.stop).toBe('kill -TERM 1001')
    expect(byPid.get(5000)!.stop).toBe('pkexec kill -TERM 5000')
    expect(byPid.get(2000)!.commandLine).toBe('node server.js --api-key ***')
  })
})

describe('groupStats', () => {
  it('sums per group for the verdict, with growth', () => {
    const stats = groupStats(PROCS, ctx, new Map([['exe:node', 300 * MB]]))
    const node = stats.find((s) => s.key === 'exe:node')!
    expect(node).toEqual({
      key: 'exe:node',
      name: 'node',
      cpuPct: 6,
      rssBytes: 2010 * MB,
      ioBps: 3 * MB,
      count: 2,
      growthBytes: 300 * MB,
      waiting: 1,
    })
  })
})
