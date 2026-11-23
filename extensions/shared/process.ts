// cspell:words apikey cmdline ksmserver kwin labwc pgid pkexec plasmashell wayfire Xorg Xwayland
/**
 * Stopping processes safely: the protected-process list, process-group choice, the stop
 * plan (signal, process group, systemd unit, container, `pkexec`) and command-line masking.
 * Shared by Port Finder and System Monitor.
 *
 * Pure functions, no host APIs. A stop plan is data: the caller decides whether and how to
 * run `plan.command`, so the dangerous part is fully testable without running anything.
 */

/** One row of the process table (from `ps -e -o pid,ppid,pgid,sid,uid,comm` and `/proc`). */
export interface ProcInfo {
  pid: number
  ppid: number
  pgid: number
  sid: number
  /** Effective UID. */
  uid: number
  /** `comm`: the kernel's short name (at most 15 characters). */
  name: string
  /** Arguments from `/proc/<pid>/cmdline`, when readable. */
  argv?: string[] | null
}

export type ProcTable = ReadonlyMap<number, ProcInfo>

export function procTable(list: readonly ProcInfo[]): Map<number, ProcInfo> {
  return new Map(list.map((p) => [p.pid, p]))
}

/** Parents of `pid`, nearest first, up to PID 1. Stops on a missing parent or a cycle. */
export function ancestors(pid: number, table: ProcTable): ProcInfo[] {
  const out: ProcInfo[] = []
  const seen = new Set<number>([pid])
  let cur = table.get(pid)
  while (cur && cur.ppid > 0 && !seen.has(cur.ppid)) {
    const parent = table.get(cur.ppid)
    if (!parent) break
    out.push(parent)
    seen.add(parent.pid)
    cur = parent
  }
  return out
}

/** `systemd → gnome-terminal → zsh → pnpm → node`: root first, ending with the process. */
export function processChain(pid: number, table: ProcTable): ProcInfo[] {
  const self = table.get(pid)
  if (!self) return []
  return [...ancestors(pid, table).reverse(), self]
}

// ── Package managers ──────────────────────────────────────────────────────────

/** Ancestors worth stopping as a whole: a dev server's `pnpm dev` and its kin. */
export const PACKAGE_MANAGERS = ['pnpm', 'npm', 'yarn', 'bun', 'cargo', 'deno', 'uv'] as const
export type PackageManager = (typeof PACKAGE_MANAGERS)[number]

const PM_SET = new Set<string>(PACKAGE_MANAGERS)
/** Script names of package managers that run inside `node`. */
const NODE_PM_SCRIPT = /^(pnpm|npm|yarn)(-cli|-\d[\w.]*)?(\.c?js|\.mjs)?$/

function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

/** The package manager this process is, or null. */
export function packageManagerOf(p: ProcInfo): PackageManager | null {
  const name = p.name.toLowerCase()
  if (PM_SET.has(name)) return name as PackageManager
  // npm sets its title to `npm run dev`; cargo watch runs as `cargo-watch`.
  const head = name.split(/[\s-]/)[0]
  if ((name.startsWith('npm ') || name.startsWith('cargo-')) && PM_SET.has(head)) {
    return head as PackageManager
  }
  if (name === 'node' || name === 'nodejs') {
    const script = p.argv?.[1]
    const m = script ? NODE_PM_SCRIPT.exec(baseName(script)) : null
    if (m) return m[1] as PackageManager
  }
  return null
}

// ── Protected processes ───────────────────────────────────────────────────────

/** The display server, compositor and session: stopping one ends the desktop. */
export const SESSION_PROCESSES: readonly string[] = [
  'gnome-shell',
  'gnome-session-b', // gnome-session-binary, cut to 15 characters
  'gnome-session',
  'kwin_wayland',
  'kwin_x11',
  'plasmashell',
  'ksmserver',
  'Xorg',
  'X',
  'Xwayland',
  'mutter',
  'Hyprland',
  'sway',
  'river',
  'niri',
  'weston',
  'labwc',
  'wayfire',
  'gdm',
  'gdm-session-wor',
  'gdm-wayland-ses',
  'gdm-x-session',
  'sddm',
  'sddm-helper',
  'lightdm',
  'dbus-daemon',
  'dbus-broker',
  'dbus-broker-lau',
  'systemd-logind',
]
const SESSION_SET = new Set(SESSION_PROCESSES)

export type ProtectedReason = 'init' | 'kernel' | 'self' | 'session'

export interface ProtectContext {
  table: ProcTable
  /** Nuxy's own PID (`process.pid` in the extension worker). */
  selfPid: number
}

function isChromiumHelper(p: ProcInfo): boolean {
  return p.argv?.some((a) => a.startsWith('--type=')) ?? false
}

/**
 * Why this process must never be stopped, or null:
 * PID 1, kernel threads, Nuxy with its launch shell and Chromium helpers, and the session.
 */
export function protectedReason(pid: number, ctx: ProtectContext): ProtectedReason | null {
  if (pid <= 1) return 'init'
  const p = ctx.table.get(pid)
  if (pid === 2 || p?.ppid === 2) return 'kernel'
  if (pid === ctx.selfPid) return 'self'
  // `systemd --user` (the per-user service manager) holds the whole session.
  if (p && (SESSION_SET.has(p.name) || p.name === 'systemd')) return 'session'
  if (ancestors(ctx.selfPid, ctx.table).some((a) => a.pid === pid)) return 'self'
  if (p && isChromiumHelper(p) && ancestors(pid, ctx.table).some((a) => a.pid === ctx.selfPid)) {
    return 'self'
  }
  return null
}

// ── Choosing what to signal ───────────────────────────────────────────────────

export type SignalTarget =
  | { scope: 'group'; pgid: number; leader: number; via: PackageManager | null }
  | { scope: 'process'; pid: number }

function groupIsSafe(pgid: number, ctx: ProtectContext): boolean {
  if (pgid <= 1) return false
  const leader = ctx.table.get(pgid)
  if (!leader || leader.pgid !== pgid) return false
  for (const p of ctx.table.values()) {
    if (p.pgid === pgid && protectedReason(p.pid, ctx) !== null) return false
  }
  return true
}

/**
 * What a signal goes to:
 * 1. the process group of the nearest package-manager ancestor (`pnpm`, `npm`, …) within the
 *    process's own group, when that ancestor leads the group;
 * 2. else the process's own group, when it leads one;
 * 3. else the process alone.
 * A group is never chosen when any member is protected (e.g. `pnpm` started from the GNOME app
 * grid shares gnome-shell's group).
 */
export function chooseSignalTarget(pid: number, ctx: ProtectContext): SignalTarget {
  const p = ctx.table.get(pid)
  if (!p) return { scope: 'process', pid }
  for (const a of ancestors(pid, ctx.table)) {
    if (a.pgid !== p.pgid) break
    const pm = packageManagerOf(a)
    if (!pm) continue
    const leader = ctx.table.get(p.pgid)
    if (leader && packageManagerOf(leader) && groupIsSafe(p.pgid, ctx)) {
      return { scope: 'group', pgid: p.pgid, leader: p.pgid, via: pm }
    }
    break
  }
  if (p.pgid === pid && groupIsSafe(pid, ctx)) {
    return { scope: 'group', pgid: pid, leader: pid, via: null }
  }
  return { scope: 'process', pid }
}

// ── Units ─────────────────────────────────────────────────────────────────────

const PROTECTED_UNITS: readonly RegExp[] = [
  /^dbus(-broker)?\.service$/,
  /^systemd-logind\.service$/,
  /^display-manager\.service$/,
  /^(gdm|sddm|lightdm)\.service$/,
  /^user@\d+\.service$/,
  /^user-runtime-dir@\d+\.service$/,
  /^init\.scope$/,
  /^org\.gnome\.Shell@.*\.service$/,
  /^gnome-session.*\.service$/,
  /^plasma-(kwin|plasmashell|ksmserver).*\.service$/,
]

/** Units that run containers: stopping one stops every container, so we stop the container. */
const RUNTIME_UNITS = new Set(['docker.service', 'containerd.service', 'podman.service'])

export type UnitBlockReason = 'unit-protected' | 'runtime'

export function unitBlockReason(unit: string): UnitBlockReason | null {
  if (RUNTIME_UNITS.has(unit)) return 'runtime'
  return PROTECTED_UNITS.some((re) => re.test(unit)) ? 'unit-protected' : null
}

// ── Stop plan ─────────────────────────────────────────────────────────────────

export const PKEXEC_CANDIDATES: readonly string[] = [
  '/usr/bin/pkexec',
  '/bin/pkexec',
  '/usr/local/bin/pkexec',
]

export type ContainerRuntime = 'docker' | 'podman'

export interface ContainerRef {
  runtime: ContainerRuntime
  id: string
  name: string
}

export interface UnitRef {
  name: string
  /** A `systemctl --user` unit (under `user@<uid>.service`). */
  user: boolean
}

export interface StopRequest {
  /** The owning process, when visible. */
  pid: number | null
  /** Owner UID when the process itself is not visible (from `ss -e` or `/proc/net`). */
  uid?: number | null
  unit: UnitRef | null
  container: ContainerRef | null
  /** SIGKILL / `docker kill` instead of SIGTERM / `docker stop`. */
  force: boolean
  /** Use `pkexec` even for an own process (after the kernel said EPERM). */
  elevate?: boolean
}

export interface StopContext extends ProtectContext {
  selfUid: number
  /** Absolute path of `pkexec`, or null when it is not installed. */
  pkexec: string | null
}

export type OwnerKind = 'process' | 'service' | 'container' | 'other-user'

export function ownerKind(req: StopRequest, ctx: StopContext): OwnerKind {
  if (req.container) return 'container'
  if (req.unit && unitBlockReason(req.unit.name) !== 'runtime') return 'service'
  const p = req.pid !== null ? ctx.table.get(req.pid) : undefined
  const uid = p?.uid ?? req.uid ?? null
  return uid === ctx.selfUid ? 'process' : 'other-user'
}

export type StopSignal = 'TERM' | 'KILL'

export type StopTarget =
  | { type: 'process'; pid: number }
  | { type: 'group'; pgid: number; leader: number; via: PackageManager | null }
  | { type: 'unit'; unit: string; user: boolean }
  | ({ type: 'container' } & ContainerRef)

export interface StopCommand {
  cmd: string
  args: string[]
}

export interface StopPlan {
  kind: OwnerKind
  target: StopTarget
  /** The signal sent, or null when systemd / the container runtime decides. */
  signal: StopSignal | null
  /** Runs through `pkexec` (asks for a password). */
  elevated: boolean
  command: StopCommand
  /** The command as shown to the user before it runs. */
  display: string
}

/** Every reason `planStop` can refuse, for callers that need a message for each. */
export const BLOCK_REASONS = [
  'init',
  'kernel',
  'self',
  'session',
  'unit-protected',
  'runtime',
  'no-force',
  'needs-pkexec',
  'unknown-owner',
] as const

export type BlockReason = (typeof BLOCK_REASONS)[number]

export type StopDecision = { ok: true; plan: StopPlan } | { ok: false; reason: BlockReason }

function command(cmd: string, args: string[], pkexec: string | null): StopCommand {
  return pkexec ? { cmd: pkexec, args: [cmd, ...args] } : { cmd, args }
}

function display(cmd: string, args: string[], elevated: boolean): string {
  return [...(elevated ? ['pkexec'] : []), cmd, ...args].join(' ')
}

function plan(
  kind: OwnerKind,
  target: StopTarget,
  signal: StopSignal | null,
  cmd: string,
  args: string[],
  pkexec: string | null
): StopDecision {
  const elevated = pkexec !== null
  return {
    ok: true,
    plan: {
      kind,
      target,
      signal,
      elevated,
      command: command(cmd, args, pkexec),
      display: display(cmd, args, elevated),
    },
  }
}

/**
 * Decides how to stop the owner of a socket, the way that sticks:
 * `docker stop` for a container, `systemctl stop` for a unit, a signal to the dev server's
 * process group, `pkexec kill` for another user's process. Returns why not when it must not.
 */
export function planStop(req: StopRequest, ctx: StopContext): StopDecision {
  const kind = ownerKind(req, ctx)
  const signal: StopSignal = req.force ? 'KILL' : 'TERM'

  if (req.container) {
    const c = req.container
    return plan(
      kind,
      { type: 'container', ...c },
      null,
      c.runtime,
      [req.force ? 'kill' : 'stop', c.name || c.id],
      null
    )
  }

  if (req.pid !== null) {
    const reason = protectedReason(req.pid, ctx)
    if (reason) return { ok: false, reason }
  }

  if (req.unit) {
    const blocked = unitBlockReason(req.unit.name)
    if (blocked) return { ok: false, reason: blocked }
    if (req.force) return { ok: false, reason: 'no-force' }
    const { name, user } = req.unit
    if (user)
      return plan(
        kind,
        { type: 'unit', unit: name, user },
        null,
        'systemctl',
        ['--user', 'stop', name],
        null
      )
    if (!ctx.pkexec) return { ok: false, reason: 'needs-pkexec' }
    return plan(
      kind,
      { type: 'unit', unit: name, user },
      null,
      'systemctl',
      ['stop', name],
      ctx.pkexec
    )
  }

  if (req.pid === null || !ctx.table.has(req.pid)) return { ok: false, reason: 'unknown-owner' }
  const pid = req.pid

  if (kind === 'other-user' || req.elevate) {
    if (!ctx.pkexec) return { ok: false, reason: 'needs-pkexec' }
    return plan(
      kind,
      { type: 'process', pid },
      signal,
      'kill',
      [`-${signal}`, String(pid)],
      ctx.pkexec
    )
  }

  const target = chooseSignalTarget(pid, ctx)
  if (target.scope === 'group') {
    return plan(
      kind,
      { type: 'group', pgid: target.pgid, leader: target.leader, via: target.via },
      signal,
      'kill',
      [`-${signal}`, '--', `-${target.pgid}`],
      null
    )
  }
  return plan(kind, { type: 'process', pid }, signal, 'kill', [`-${signal}`, String(pid)], null)
}

// ── Command-line masking ──────────────────────────────────────────────────────

export const MASK = '***'

/** Last word of a flag or variable name that marks its value as a secret. */
const SECRET_WORDS = new Set([
  'password',
  'passwd',
  'pass',
  'passphrase',
  'secret',
  'token',
  'key',
  'apikey',
  'auth',
  'authorization',
  'credential',
  'credentials',
  'cookie',
])

function isSecretName(name: string): boolean {
  const parts = name.toLowerCase().split(/[-_.]/)
  return SECRET_WORDS.has(parts[parts.length - 1])
}

const FLAG_EQ = /^(--?[A-Za-z][\w.-]*)=(.*)$/s
const FLAG = /^--?[A-Za-z][\w.-]*$/
const ENV_EQ = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/s
const HEADER = /^([A-Za-z][A-Za-z0-9-]*)\s*:\s*\S.*$/s
const URL_PASSWORD = /([a-z][a-z0-9+.-]*:\/\/[^\s:/@]*):([^\s@/]*)@/gi

function maskUrls(s: string): string {
  return s.replace(URL_PASSWORD, `$1:${MASK}@`)
}

function maskOne(arg: string): string {
  let m = FLAG_EQ.exec(arg)
  if (m) return isSecretName(m[1].replace(/^-+/, '')) ? `${m[1]}=${MASK}` : maskUrls(arg)
  m = ENV_EQ.exec(arg)
  if (m) return isSecretName(m[1]) ? `${m[1]}=${MASK}` : maskUrls(arg)
  m = HEADER.exec(arg)
  if (m && isSecretName(m[1])) return `${m[1]}: ${MASK}`
  return maskUrls(arg)
}

function maskList(argv: readonly string[]): string[] {
  const out: string[] = []
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    out.push(maskOne(arg))
    const next = argv[i + 1]
    if (
      FLAG.test(arg) &&
      isSecretName(arg.replace(/^-+/, '')) &&
      next !== undefined &&
      !next.startsWith('-')
    ) {
      out.push(MASK)
      i++
    }
  }
  return out
}

/**
 * Hides secrets in a command line: `--password=…`, `--token …`, `*_KEY=…`, `*_SECRET=…`,
 * `Authorization: …` and `user:pass@` in URLs. A process that rewrote its command line into
 * one string (`nginx: master process`, `npm run dev`) is split on spaces first.
 */
export function maskArgv(argv: readonly string[]): string[] {
  if (argv.length === 1 && /\s/.test(argv[0])) {
    const words = argv[0].split(/\s+/).filter(Boolean)
    const masked = maskList(words)
    return masked.every((w, i) => w === words[i]) ? [maskOne(argv[0])] : [masked.join(' ')]
  }
  return maskList(argv)
}

function quote(arg: string): string {
  if (arg !== '' && !/[\s'"\\$`]/.test(arg)) return arg
  return `'${arg.replace(/'/g, `'\\''`)}'`
}

/** A shell-like command line for display: arguments with spaces or quotes are quoted. */
export function formatArgv(argv: readonly string[]): string {
  return argv.map(quote).join(' ')
}

/** The masked command line, ready to show or copy. */
export function maskCommandLine(argv: readonly string[]): string {
  return formatArgv(maskArgv(argv))
}
