// cspell:words alanı lsof snapper realpath
import type { CoreContext } from '@nuxyorg/extension-sdk'
import type {
  ActionResult,
  CandidateId,
  CandidatesPayload,
  CandidatesReply,
  CandidateView,
  CleanupPayload,
  Entry,
  EvalItem,
  EvalPayload,
  GapExplanation,
  Missing,
  Partition,
  PartitionsReply,
  Plan,
  ScanPayload,
  ScanReply,
  ScanStatus,
} from './types.ts'
import { CANDIDATES, candidateById } from './utils/candidates/index.ts'
import type {
  Candidate,
  PlanContext,
  ProbeContext,
  ProbeResult,
  Run,
} from './utils/candidates/types.ts'
import { createProjectScanner } from './utils/projects.ts'
import { ScanCache, type CachedScan } from './utils/cache.ts'
import { topBySize } from './utils/parse-find.ts'
import { explainGap, parseLsofDeleted, parseSnapperList } from './utils/discrepancy.ts'
import { guardTrash, normalizePath } from './utils/guard.ts'
import { DF_ARGS, DF_LOCAL_ARGS, parseDf, parseProcMounts } from './utils/parse-df.ts'
import { parseDuTotals } from './utils/parse-du.ts'
import { folderCommands, largestCommand, ScanJob } from './utils/scan.ts'
import { displayCommand } from './utils/candidates/common.ts'
import { formatBytes, usedPct, usedShare } from './utils/format.ts'
import { diskSummary, isWatched } from './utils/summary.ts'
import { DIAG_SUMMARY_CHANNEL, type DiagSummary } from '../shared/diag-summary.ts'
import { runElevated } from '../shared/elevated.ts'

export const EXT_ID = 'com.nuxy.disk-usage'

/** Which package provides each program, for the "required: X" message. */
const PACKAGES: Record<string, string> = {
  df: 'coreutils',
  du: 'coreutils',
  realpath: 'coreutils',
  timeout: 'coreutils',
  env: 'coreutils',
  find: 'findutils',
  gio: 'glib2',
  lsof: 'lsof',
  pkexec: 'polkit',
  snapper: 'snapper',
}

/** `core.shell.exec` has no time limit: every command runs under `timeout`, in seconds. */
const LIMIT = {
  df: 10,
  realpath: 5,
  gio: 120,
  lsof: 10,
  sizes: 30,
  folder: 900,
  largest: 600,
}

/** Probes run again when the last run is older than this. */
const CANDIDATES_FRESH_MS = 5 * 60_000
/** The glance re-reads `df` at most this often. */
const GLANCE_DF_MS = 60_000
/** A low-space glance stays for this long after it first shows (several window openings). */
const GLANCE_GRACE_MS = 60_000
const DAY_MS = 86_400_000
const LOW_SPACE_SHARE = 0.95
/** Finished jobs kept for `scanStatus`. */
const KEEP_JOBS = 8
/** How long a "program installed?" answer is reused. */
const WHICH_MS = 60_000

const KEYWORDS = ['disk', 'space', 'du', 'storage', 'disk usage', 'free space', 'disk alanı', 'yer']

const DEFAULTS = {
  staleDays: 30,
  oldDownloadsDays: 90,
  crossFilesystems: false,
  showHidden: true,
  lowSpaceWarning: true,
}

export interface DiskUsageEnv {
  now: () => number
  /** Folders searched for programs (`$PATH`). */
  pathDirs: string[]
}

interface JobRecord {
  job: ScanJob
  /** The previous scan of the folder, shown until the new one has entries. */
  cached: CachedScan | null
  gap: GapExplanation | null
  /** Path the UI is viewing (the scan root, or a child under a deep/in-progress scan). */
  viewPath: string
  /** `readDir` names for `viewPath`, so the list paints before sizes arrive. */
  listing: Entry[]
}

interface StoredCandidates {
  at: number
  candidates: CandidateView[]
}

export function matchesKeyword(text: string): boolean {
  const q = text.trim().toLocaleLowerCase()
  if (!q) return false
  return KEYWORDS.some((k) => k === q || (q.length >= 3 && k.startsWith(q)))
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

function parentOf(path: string): string {
  const i = path.lastIndexOf('/')
  return i <= 0 ? '/' : path.slice(0, i)
}

function missing(program: string): Missing {
  const name = baseName(program)
  return { program: name, pkg: PACKAGES[name] ?? name }
}

export function createDiskUsage(core: CoreContext, env: DiskUsageEnv): void {
  core.registry.registerTool({ name: 'disk-usage' })
  core.registry.registerProvider({ name: 'disk-usage' })

  const home = normalizePath(core.fs.homedir()) ?? '/'
  const cache = new ScanCache(core.storage)
  const t = (key: string, vars?: Record<string, string | number>) => core.i18n.t(key, vars)

  // ── Helpers ─────────────────────────────────────────────────────────────────

  async function run(cmd: string, args: string[], secs: number): Promise<Run> {
    try {
      const res = await core.shell.exec('timeout', ['-k', '2', String(secs), cmd, ...args], {
        maxBuffer: 64 * 1024 * 1024,
      })
      const stderr = res.stderr ?? ''
      // timeout (and env) exit 127 when they cannot find the program.
      if (res.code === 127 && (!stderr || /failed to run command|No such file/i.test(stderr))) {
        const program = cmd === 'env' ? (args.find((a) => !a.includes('=')) ?? cmd) : cmd
        return { ok: false, missing: missing(program) }
      }
      return { ok: true, code: res.code, stdout: res.stdout ?? '', stderr }
    } catch (err) {
      core.logger.warn(`disk-usage: timeout unavailable: ${String(err)}`)
      return { ok: false, missing: missing('timeout') }
    }
  }

  async function setting<T>(key: keyof typeof DEFAULTS, fallback: T): Promise<T> {
    try {
      const v = await core.settings.read<unknown>(key)
      if (v === null || v === undefined || v === '') return fallback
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

  const whichCache = new Map<string, { at: number; path: string | null }>()
  async function which(program: string): Promise<string | null> {
    const hit = whichCache.get(program)
    if (hit && env.now() - hit.at < WHICH_MS) return hit.path
    let found: string | null = null
    for (const dir of env.pathDirs) {
      const p = `${dir}/${program}`
      if (await core.fs.fileExists(p).catch(() => false)) {
        found = p
        break
      }
    }
    whichCache.set(program, { at: env.now(), path: found })
    return found
  }
  const has = async (program: string) => (await which(program)) !== null

  async function mountPoints(): Promise<string[]> {
    try {
      const [entry] = await core.fs.readMany(['/proc/mounts'])
      return entry?.content ? parseProcMounts(entry.content).map((m) => m.target) : []
    } catch {
      return []
    }
  }

  async function sizes(paths: string[]): Promise<Map<string, number>> {
    if (paths.length === 0) return new Map()
    const r = await run('du', ['-0', '-s', '-x', '-B1', '--', ...paths], LIMIT.sizes)
    return r.ok ? parseDuTotals(r.stdout) : new Map()
  }

  async function readPartitions(args: readonly string[]): Promise<PartitionsReply> {
    const r = await run('df', [...args], LIMIT.df)
    if (!r.ok) return { partitions: [], home, missing: r.missing }
    // df exits 1 when one mount cannot be read; the other lines are right.
    return { partitions: parseDf(r.stdout), home }
  }

  /** An absolute folder this user may scan (not another user's home). */
  function scanPath(raw: unknown): string {
    const p = normalizePath(typeof raw === 'string' && raw ? raw : home)
    if (!p) throw new Error('disk-usage: the path must be absolute')
    const homes = parentOf(home)
    const otherHome =
      homes !== '/' && p.startsWith(`${homes}/`) && p !== home && !p.startsWith(`${home}/`)
    if (otherHome) throw new Error('disk-usage: other users’ homes are not scanned')
    return p
  }

  // ── Partitions ──────────────────────────────────────────────────────────────

  core.ipc.handle('partitions', async (): Promise<PartitionsReply> => readPartitions(DF_ARGS))

  // ── Scans ───────────────────────────────────────────────────────────────────

  const jobs = new Map<string, JobRecord>()
  let jobSeq = 0
  let mountsOfJobs: string[] = []

  function cancelKind(kind: 'folder' | 'largest'): void {
    for (const rec of jobs.values()) if (rec.job.spec.kind === kind) rec.job.cancel()
  }

  /** Cancel running folder jobs that do not already cover `path`. */
  function cancelFolderUnlessCovers(path: string): void {
    for (const rec of jobs.values()) {
      if (rec.job.spec.kind === 'folder' && rec.job.running && !rec.job.covers(path)) {
        rec.job.cancel()
      }
    }
  }

  function findCoveringFolder(path: string): JobRecord | null {
    for (const rec of jobs.values()) {
      if (rec.job.spec.kind === 'folder' && rec.job.running && rec.job.covers(path)) return rec
    }
    return null
  }

  /** True when the running job already knows every child's size under `path`. */
  function folderSized(job: ScanJob, path: string): boolean {
    const slice = job.childrenOf(path)
    if (!slice) return false
    if (slice.entries.length === 0) return slice.total !== null
    return slice.entries.every((e) => e.bytes !== null)
  }

  function pruneJobs(): void {
    const done = [...jobs.entries()].filter(([, r]) => !r.job.running)
    for (const [id] of done.slice(0, Math.max(0, jobs.size - KEEP_JOBS))) jobs.delete(id)
  }

  function listingEntries(
    path: string,
    listing: ReadonlyArray<{ name: string; isDir: boolean }>
  ): Entry[] {
    const prefix = path === '/' ? '/' : `${path}/`
    return listing.map((e) => ({
      name: e.name,
      path: prefix + e.name,
      bytes: null,
      mtimeMs: null,
      isDir: e.isDir,
    }))
  }

  /** Overlay scanner sizes onto a `readDir` listing; keep scanner-only names too. */
  function mergeListing(listing: Entry[], sized: Entry[]): Entry[] {
    if (listing.length === 0) return sized
    const byName = new Map(sized.map((e) => [e.name, e]))
    const merged = listing.map((e) => {
      const s = byName.get(e.name)
      return s
        ? { ...e, bytes: s.bytes, mtimeMs: s.mtimeMs ?? e.mtimeMs, isDir: e.isDir || s.isDir }
        : e
    })
    for (const s of sized) {
      if (!listing.some((e) => e.name === s.name)) merged.push(s)
    }
    return topBySize(merged, merged.length)
  }

  function present(status: ScanStatus, showHidden: boolean, mounts: string[]): ScanStatus {
    const entries = (
      showHidden ? status.entries : status.entries.filter((e) => !e.name.startsWith('.'))
    ).map((e) => {
      const blocked = guardTrash(e.path, { home, mounts })
      return blocked ? { ...e, blocked } : e
    })
    return { ...status, entries }
  }

  function cachedStatus(c: CachedScan): ScanStatus {
    return {
      id: null,
      kind: 'folder',
      path: c.path,
      state: 'done',
      scanner: c.scanner,
      entries: c.entries,
      total: c.total,
      current: null,
      startedAt: c.at - c.elapsedMs,
      finishedAt: c.at,
      elapsedMs: c.elapsedMs,
      ...(c.partial ? { partial: true } : {}),
      cachedAt: c.at,
    }
  }

  async function statusOf(rec: JobRecord): Promise<ScanStatus> {
    const snap = rec.job.snapshot(rec.viewPath)
    let entries = mergeListing(rec.listing, snap.entries)
    let total = snap.total
    let cachedAt: number | undefined
    if (rec.job.running && !entries.some((e) => e.bytes !== null) && rec.cached) {
      entries = mergeListing(
        rec.listing.length ? rec.listing : rec.cached.entries,
        rec.cached.entries
      )
      total = rec.cached.total
      cachedAt = rec.cached.at
    }
    const status: ScanStatus = {
      ...snap,
      path: rec.viewPath,
      entries,
      total,
      gap: rec.gap,
      ...(cachedAt !== undefined ? { cachedAt } : {}),
    }
    return present(status, await setting('showHidden', DEFAULTS.showHidden), mountsOfJobs)
  }

  async function gapOf(
    path: string,
    scanned: number,
    mounts: string[]
  ): Promise<GapExplanation | null> {
    const { partitions } = await readPartitions(DF_ARGS)
    const partition = partitions.find((p) => p.target === path)
    if (!partition) return null
    const [snap, lsof] = await Promise.all([
      partition.fstype === 'btrfs' && (await has('snapper'))
        ? run('snapper', ['list'], LIMIT.lsof)
        : null,
      run('lsof', ['-nP', '-w', '+L1', '-Fpcsn'], LIMIT.lsof),
    ])
    return explainGap({
      partition,
      scannedBytes: scanned,
      snapshots:
        snap?.ok && snap.code === 0
          ? { tool: 'snapper', count: parseSnapperList(snap.stdout) }
          : null,
      deleted: lsof.ok ? parseLsofDeleted(lsof.stdout) : [],
      mounts,
    })
  }

  async function finished(rec: JobRecord, mounts: string[]): Promise<void> {
    const s = rec.job.snapshot(rec.job.spec.path)
    if (s.state !== 'done' || s.kind !== 'folder') return
    const at = env.now()
    const folders = rec.job.folderCache()
    for (const f of folders) {
      await cache.put({
        at,
        path: f.path,
        scanner: s.scanner,
        total: f.total,
        elapsedMs: s.elapsedMs,
        partial: s.partial === true,
        entries: f.entries,
      })
    }
    const rootTotal = folders.find((f) => f.path === rec.job.spec.path)?.total ?? s.total
    if (rootTotal !== null && mounts.includes(rec.job.spec.path)) {
      rec.gap = await gapOf(rec.job.spec.path, rootTotal, mounts).catch(() => null)
    }
  }

  async function startJob(
    kind: 'folder' | 'largest',
    path: string,
    cached: CachedScan | null
  ): Promise<ScanReply> {
    const [listing, mounts, cross, gdu, dust] = await Promise.all([
      kind === 'folder' ? core.fs.readDir(path).catch(() => []) : Promise.resolve([]),
      mountPoints(),
      setting('crossFilesystems', DEFAULTS.crossFilesystems),
      kind === 'folder' ? has('gdu') : false,
      kind === 'folder' ? has('dust') : false,
    ])
    mountsOfJobs = mounts
    const id = `${kind}-${++jobSeq}`
    const commands =
      kind === 'folder'
        ? folderCommands(gdu ? 'gdu' : dust ? 'dust' : 'du', path, {
            cross,
            limitSecs: LIMIT.folder,
          })
        : [largestCommand(path, LIMIT.largest)]
    if (kind === 'folder') cancelFolderUnlessCovers(path)
    else cancelKind(kind)
    const seed = kind === 'folder' ? listingEntries(path, listing) : []
    const job = new ScanJob(
      { id, kind, path, commands, isDir: new Map(listing.map((e) => [e.name, e.isDir])) },
      { spawn: (cmd, args) => core.shell.spawn(cmd, args), now: env.now }
    )
    const rec: JobRecord = { job, cached, gap: null, viewPath: path, listing: seed }
    jobs.set(id, rec)
    pruneJobs()
    job.start()
    void job.done
      .then(() => finished(rec, mounts))
      .catch((err) => core.logger.warn(`disk-usage: ${String(err)}`))
    return { status: await statusOf(rec), jobId: id }
  }

  core.ipc.handle('scan', async (payload: unknown): Promise<ScanReply> => {
    const p = (payload ?? {}) as ScanPayload
    const path = scanPath(p.path)
    const cached = await cache.get(path, env.now())
    if (cached && p.force !== true && ScanCache.isFresh(cached, env.now())) {
      const [mounts, showHidden, listing] = await Promise.all([
        mountPoints(),
        setting('showHidden', DEFAULTS.showHidden),
        core.fs.readDir(path).catch(() => []),
      ])
      // du --max-depth leaves leaf folders with no recorded children → isDir false in
      // the cache. Overlay readDir so Enter still opens real directories.
      const status = present(
        {
          ...cachedStatus(cached),
          entries: mergeListing(listingEntries(path, listing), cached.entries),
        },
        showHidden,
        mounts
      )
      return { status, jobId: null }
    }
    if (p.force !== true) {
      const covering = findCoveringFolder(path)
      if (covering) {
        const sameRoot = covering.job.spec.path === path
        const sized = folderSized(covering.job, path)
        // Same root, or this folder already has sizes from the parent walk: keep it.
        // Otherwise cancel the parent and scan here so the open folder is prioritized.
        if (sameRoot || sized) {
          const listing = await core.fs.readDir(path).catch(() => [])
          covering.viewPath = path
          covering.listing = listingEntries(path, listing)
          covering.cached = cached
          return { status: await statusOf(covering), jobId: covering.job.spec.id }
        }
        covering.job.cancel()
      }
    }
    return startJob('folder', path, cached)
  })

  core.ipc.handle('largest', async (payload: unknown): Promise<ScanReply> => {
    const path = scanPath((payload as ScanPayload | null)?.path)
    return startJob('largest', path, null)
  })

  core.ipc.handle('scanStatus', async (payload: unknown): Promise<ScanStatus | null> => {
    const rec = jobs.get(String((payload as { id?: unknown } | null)?.id ?? ''))
    return rec ? statusOf(rec) : null
  })

  core.ipc.handle('cancel', async (payload: unknown): Promise<{ ok: boolean }> => {
    const rec = jobs.get(String((payload as { id?: unknown } | null)?.id ?? ''))
    rec?.job.cancel()
    return { ok: rec !== undefined }
  })

  /** The tool closed: nothing keeps reading the disk. */
  core.ipc.handle('stop', async (): Promise<{ ok: boolean }> => {
    for (const rec of jobs.values()) rec.job.cancel()
    return { ok: true }
  })

  // ── Trash ───────────────────────────────────────────────────────────────────

  async function trashOne(raw: unknown): Promise<ActionResult> {
    const path = typeof raw === 'string' ? normalizePath(raw) : null
    if (!path) return { outcome: 'blocked', reason: 'invalid' }
    const mounts = await mountPoints()
    const literal = guardTrash(path, { home, mounts })
    if (literal) return { outcome: 'blocked', reason: literal }
    // Symlinks in the parent could point anywhere: judge the real place too.
    const real = await run('realpath', ['-z', '-e', '--', parentOf(path), home], LIMIT.realpath)
    if (!real.ok) return { outcome: 'missing', missing: real.missing }
    const [realParent, realHome] = real.stdout.split('\0')
    if (!realParent) return { outcome: 'gone' }
    const reason = guardTrash(path, { home, mounts, realParent, realHome: realHome || null })
    if (reason) return { outcome: 'blocked', reason }

    const display = displayCommand('gio', ['trash', '--', path])
    core.logger.info(`disk-usage: ${display}`)
    const r = await run('gio', ['trash', '--', path], LIMIT.gio)
    if (!r.ok) return { outcome: 'missing', display, missing: r.missing }
    if (r.code !== 0) {
      const text = `${r.stderr}\n${r.stdout}`
      if (/no such file/i.test(text)) return { outcome: 'gone', display }
      if (/permission denied|not permitted/i.test(text)) return { outcome: 'permission', display }
      return { outcome: 'failed', display, message: text.trim().slice(0, 300) || `exit ${r.code}` }
    }
    await cache.invalidate(path)
    return { outcome: 'done', display }
  }

  core.ipc.handle(
    'trash',
    async (payload: unknown): Promise<ActionResult> =>
      trashOne((payload as { path?: unknown } | null)?.path)
  )

  /** Shows a folder (or a file's folder) in the file manager. */
  core.ipc.handle('reveal', async (payload: unknown): Promise<{ ok: boolean }> => {
    const p = (payload ?? {}) as { path?: unknown; isDir?: unknown }
    const path = typeof p.path === 'string' ? normalizePath(p.path) : null
    if (!path) return { ok: false }
    await core.shell.open(p.isDir === true ? path : parentOf(path))
    return { ok: true }
  })

  // ── Reclaimable ─────────────────────────────────────────────────────────────

  /** Results of this session's probes: the only source of plans that run. */
  const live = new Map<CandidateId, ProbeResult | null>()
  let liveAt = 0
  const views = new Map<CandidateId, CandidateView>()
  let viewsAt = 0
  let storedLoaded = false
  let probing: Promise<void> | null = null

  async function probeContext(): Promise<ProbeContext> {
    const [staleDays, oldDownloadsDays] = await Promise.all([
      setting('staleDays', DEFAULTS.staleDays),
      setting('oldDownloadsDays', DEFAULTS.oldDownloadsDays),
    ])
    const ctx: ProbeContext = {
      home,
      now: env.now(),
      staleDays,
      oldDownloadsDays,
      run,
      sizes,
      exists: (p) => core.fs.fileExists(p).catch(() => false),
      readDir: (p) => core.fs.readDir(p).catch(() => []),
      has,
      projects: () => Promise.resolve(null),
    }
    ctx.projects = createProjectScanner(ctx)
    return ctx
  }

  async function planContext(): Promise<PlanContext> {
    return { home, pkexec: await which('pkexec') }
  }

  async function probeOne(c: Candidate, ctx: ProbeContext): Promise<ProbeResult | null> {
    let timer: ReturnType<typeof setTimeout> | undefined
    // Each command has its own limit; this caps a probe that runs several.
    const cap = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), (c.limitSecs + LIMIT.sizes + 5) * 1000)
    })
    try {
      return await Promise.race([c.probe(ctx), cap])
    } catch (err) {
      core.logger.warn(`disk-usage: probe ${c.id} failed: ${String(err)}`)
      return null
    } finally {
      clearTimeout(timer)
    }
  }

  function viewOf(c: Candidate, probe: ProbeResult, ctx: PlanContext): CandidateView {
    const plan = c.plan(probe, ctx)
    let miss = probe.missing
    // A plan that exists with pkexec but not without: pkexec is what is missing.
    if (!plan && !miss && !ctx.pkexec && c.plan(probe, { ...ctx, pkexec: '/usr/bin/pkexec' })) {
      miss = missing('pkexec')
    }
    return {
      id: c.id,
      bytes: probe.bytes,
      items: probe.items ?? [],
      ...(probe.detail ? { detail: probe.detail } : {}),
      plan,
      ...(c.altPlan ? { altPlan: c.altPlan(probe, ctx) } : {}),
      perItem: c.perItem,
      ...(miss ? { missing: miss } : {}),
      ...(probe.error ? { error: probe.error } : {}),
    }
  }

  function record(c: Candidate, probe: ProbeResult | null, ctx: PlanContext): void {
    live.set(c.id, probe)
    if (probe) views.set(c.id, viewOf(c, probe, ctx))
    else views.delete(c.id)
  }

  async function saveViews(): Promise<void> {
    const data: StoredCandidates = { at: viewsAt, candidates: [...views.values()] }
    await core.storage.write('candidates.json', data).catch(() => {})
  }

  async function probeAll(): Promise<void> {
    const [ctx, planCtx] = await Promise.all([probeContext(), planContext()])
    await Promise.all(CANDIDATES.map(async (c) => record(c, await probeOne(c, ctx), planCtx)))
    liveAt = env.now()
    viewsAt = liveAt
    await saveViews()
  }

  async function reprobe(c: Candidate): Promise<void> {
    const [ctx, planCtx] = await Promise.all([probeContext(), planContext()])
    record(c, await probeOne(c, ctx), planCtx)
    await saveViews()
  }

  async function loadStored(): Promise<void> {
    if (storedLoaded) return
    storedLoaded = true
    try {
      const s = await core.storage.read<StoredCandidates>('candidates.json')
      if (!s || !Array.isArray(s.candidates) || views.size > 0) return
      for (const v of s.candidates) if (candidateById(v.id)) views.set(v.id, v)
      viewsAt = Number(s.at) || 0
    } catch {
      // Only slower.
    }
  }

  function reply(): CandidatesReply {
    const order = new Map(CANDIDATES.map((c, i) => [c.id, i]))
    const candidates = [...views.values()].sort(
      (a, b) => b.bytes - a.bytes || (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0)
    )
    const totalBytes = candidates
      .filter((c) => c.plan && c.plan.kind !== 'info')
      .reduce((a, c) => a + c.bytes, 0)
    return { candidates, totalBytes, at: viewsAt, running: probing !== null }
  }

  core.ipc.handle('candidates', async (payload: unknown): Promise<CandidatesReply> => {
    await loadStored()
    const refresh = (payload as CandidatesPayload | null)?.refresh === true
    if (!probing && (refresh || liveAt === 0 || env.now() - liveAt > CANDIDATES_FRESH_MS)) {
      probing = probeAll()
        .catch((err) => core.logger.warn(`disk-usage: probes failed: ${String(err)}`))
        .finally(() => {
          probing = null
        })
    }
    return reply()
  })

  /** Root clean-up through `core.elevate`: no password while an admin session is open. */
  async function elevated(cmd: string, args: string[], secs: number): Promise<Run> {
    const res = await runElevated(core, cmd, args, secs)
    return res.ok ? res : { ok: false, missing: missing(res.missing) }
  }

  async function runPlan(
    plan: Extract<Plan, { kind: 'command' }>,
    ctx: PlanContext
  ): Promise<ActionResult> {
    const display = plan.display
    if (plan.elevated && !ctx.pkexec)
      return { outcome: 'missing', display, missing: missing('pkexec') }
    core.logger.info(`disk-usage: ${display}`)
    const res = plan.elevated
      ? await elevated(plan.cmd, plan.args, plan.limitSecs)
      : await run(plan.cmd, plan.args, plan.limitSecs)
    if (!res.ok) return { outcome: 'missing', display, missing: res.missing }
    if (res.code === 0) return { outcome: 'done', display }
    const text = `${res.stderr}\n${res.stdout}`
    if (res.code === 124) return { outcome: 'failed', display, message: 'timeout' }
    if (plan.elevated && res.code === 126) return { outcome: 'cancelled', display }
    if (
      /not permitted|permission denied|not authorized|interactive authentication/i.test(text) ||
      (plan.elevated && res.code === 127)
    ) {
      return { outcome: 'permission', display }
    }
    return { outcome: 'failed', display, message: text.trim().slice(0, 300) || `exit ${res.code}` }
  }

  async function trashAll(paths: string[], display: string): Promise<ActionResult> {
    for (const p of paths) {
      const r = await trashOne(p)
      if (r.outcome !== 'done') return { ...r, display: r.display ?? display }
    }
    return { outcome: 'done', display }
  }

  core.ipc.handle('cleanup', async (payload: unknown): Promise<ActionResult> => {
    const p = (payload ?? {}) as CleanupPayload
    const c = candidateById(String(p.id ?? ''))
    if (!c) return { outcome: 'gone' }
    let probe = live.get(c.id)
    if (probe === undefined) {
      probe = await probeOne(c, await probeContext())
      live.set(c.id, probe)
    }
    if (!probe) return { outcome: 'gone' }
    const ctx = await planContext()
    const items = Array.isArray(p.items)
      ? p.items.filter((x): x is string => typeof x === 'string')
      : undefined
    const plan = p.alt === true ? (c.altPlan?.(probe, ctx) ?? null) : c.plan(probe, ctx, items)
    if (!plan) {
      if (probe.missing) return { outcome: 'missing', missing: probe.missing }
      if (!ctx.pkexec && c.plan(probe, { ...ctx, pkexec: '/usr/bin/pkexec' }, items)) {
        return { outcome: 'missing', missing: missing('pkexec') }
      }
      return { outcome: 'gone' }
    }
    if (plan.kind === 'info') return { outcome: 'blocked', display: plan.display }
    const result =
      plan.kind === 'trash' ? await trashAll(plan.paths, plan.display) : await runPlan(plan, ctx)
    if ((result.outcome === 'done' || plan.kind === 'trash') && !probing) {
      probing = reprobe(c)
        .catch((err) => core.logger.warn(`disk-usage: ${String(err)}`))
        .finally(() => {
          probing = null
        })
    }
    return result
  })

  // ── Glance and omnibar ──────────────────────────────────────────────────────

  let glanceDf: { at: number; partitions: Partition[] } | null = null
  /** When each mount's low-space glance first showed. */
  const shownAt = new Map<string, number>()

  /** Local partitions, read at most once a minute (glance and hub summary share them). */
  async function localPartitions(): Promise<{ at: number; partitions: Partition[] }> {
    const now = env.now()
    if (!glanceDf || now - glanceDf.at > GLANCE_DF_MS) {
      glanceDf = { at: now, partitions: (await readPartitions(DF_LOCAL_ARGS)).partitions }
    }
    return glanceDf
  }

  async function glance(): Promise<EvalItem[]> {
    if (!(await setting('lowSpaceWarning', DEFAULTS.lowSpaceWarning))) return []
    const now = env.now()
    const { partitions } = await localPartitions()
    const items: EvalItem[] = []
    for (const p of partitions) {
      const share = usedShare(p)
      if (!isWatched(p) || share < LOW_SPACE_SHARE) continue
      const first = shownAt.get(p.target)
      if (first === undefined || now - first >= DAY_MS) shownAt.set(p.target, now)
      else if (now - first >= GLANCE_GRACE_MS) continue
      items.push({
        id: `${EXT_ID}:low:${p.target}`,
        title: t('glance.low', { mount: p.target, pct: usedPct(p) }),
        subtitle: t('glance.free', { free: formatBytes(p.avail) }),
        icon: 'archive',
        execute: { channel: 'open', payload: {} },
      })
    }
    return items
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
            icon: 'archive',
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

  // PC Health's hub: fill level and the last known reclaimable space; never probes or scans.
  core.ipc.handle(
    DIAG_SUMMARY_CHANNEL,
    async (): Promise<DiagSummary> => {
      const df = await localPartitions()
      await loadStored()
      return diskSummary({
        partitions: df.partitions,
        reclaimBytes: reply().totalBytes,
        at: df.at,
        running: probing !== null,
        t,
      })
    },
    { expose: 'public' }
  )
}

export function register(core: CoreContext): void {
  createDiskUsage(core, {
    now: Date.now,
    pathDirs: (process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin')
      .split(':')
      .filter((d) => d.startsWith('/')),
  })
}
