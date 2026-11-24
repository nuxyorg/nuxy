import type { CandidateItem, Missing, Plan } from '../../types.ts'
import type { PlanContext, ProbeContext, ProbeResult, Run } from './types.ts'

/** Time limit of a clean-up command, in seconds (pkexec waits for the password dialog). */
export const CLEANUP_SECS = 120
/** Folders smaller than this are not worth a row. */
export const MIN_BYTES = 1_000_000

/** A word as a shell would need it, for the command shown before it runs. */
export function shellWord(s: string): string {
  return /^[\w@%+=:,./~-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`
}

export function displayCommand(cmd: string, args: readonly string[]): string {
  return [cmd, ...args].map(shellWord).join(' ')
}

export function trashPlan(paths: string[]): Plan | null {
  if (paths.length === 0) return null
  return { kind: 'trash', paths, display: displayCommand('gio', ['trash', '--', ...paths]) }
}

export function commandPlan(
  cmd: string,
  args: string[],
  opts: { elevated?: boolean; limitSecs?: number },
  ctx: PlanContext
): Plan | null {
  const elevated = opts.elevated === true
  if (elevated && !ctx.pkexec) return null
  const shown = displayCommand(cmd, args)
  return {
    kind: 'command',
    cmd,
    args,
    elevated,
    limitSecs: opts.limitSecs ?? CLEANUP_SECS,
    display: elevated ? `pkexec ${shown}` : shown,
  }
}

/** Paths of the chosen items (all when `ids` is omitted); unknown ids are ignored. */
export function chosenPaths(probe: ProbeResult, ids?: string[]): string[] {
  const items = probe.items ?? []
  const pick = ids ? items.filter((i) => ids.includes(i.id)) : items
  return pick.map((i) => i.path).filter((p): p is string => typeof p === 'string')
}

/** `/home/user/x` → `~/x`. */
export function tilde(home: string, path: string): string {
  if (path === home) return '~'
  return path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path
}

export function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

export function parentOf(path: string): string {
  const i = path.lastIndexOf('/')
  return i <= 0 ? '/' : path.slice(0, i)
}

/** Output of a command that worked (exit 0), or null. */
export function okText(r: Run): string | null {
  return r.ok && r.code === 0 ? r.stdout : null
}

/** `du`/`find` exit 1 when some folders could not be read: the rest is right. */
export function readable(r: Run): boolean {
  return r.ok && (r.code === 0 || (r.code === 1 && r.stdout.length > 0))
}

export function sum(items: readonly { bytes: number }[]): number {
  return items.reduce((a, i) => a + i.bytes, 0)
}

export function bySize<T extends { bytes: number }>(list: T[]): T[] {
  return [...list].sort((a, b) => b.bytes - a.bytes)
}

/** One folder measured with `du -s`; null when it is missing or empty. */
export async function folderSize(ctx: ProbeContext, path: string): Promise<number | null> {
  const bytes = (await ctx.sizes([path])).get(path) ?? 0
  return bytes > 0 ? bytes : null
}

/** Items for a list of paths, sized in one `du` call (biggest first, empty ones dropped). */
export async function sizedItems(
  ctx: ProbeContext,
  list: Array<{ path: string; label: string; mtimeMs?: number | null }>
): Promise<CandidateItem[]> {
  if (list.length === 0) return []
  const sizes = await ctx.sizes(list.map((x) => x.path))
  const items: CandidateItem[] = []
  for (const x of list) {
    const bytes = sizes.get(x.path) ?? 0
    if (bytes <= 0) continue
    const item: CandidateItem = { id: x.path, label: x.label, path: x.path, bytes }
    if (typeof x.mtimeMs === 'number') item.mtimeMs = x.mtimeMs
    items.push(item)
  }
  return bySize(items)
}

export function missingOf(program: string, pkg: string): Missing {
  return { program, pkg }
}
