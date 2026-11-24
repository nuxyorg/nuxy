// cspell:words gnupg
import type { GuardReason } from '../types.ts'

/**
 * Paths that are never trashed. Anything outside `$HOME` is refused anyway; this list
 * names the reason ("system") for the folders a user is most likely to try.
 */
export const SYSTEM_PATHS: readonly string[] = [
  '/bin',
  '/boot',
  '/dev',
  '/etc',
  '/home',
  '/lib',
  '/lib64',
  '/media',
  '/mnt',
  '/opt',
  '/proc',
  '/root',
  '/run',
  '/sbin',
  '/srv',
  '/sys',
  '/tmp',
  '/usr',
  '/var',
  '/var/home',
  '/var/lib',
  '/var/log',
  '/var/cache',
]

/** Folders in `$HOME` a session cannot live without (their children are fine). */
const HOME_PROTECTED = new Set([
  '.ssh',
  '.gnupg',
  '.pki',
  '.config',
  '.local',
  '.local/share',
  '.local/state',
  '.local/bin',
  '.cache',
  '.nuxy',
])

const TRASH_DIR = '.local/share/Trash'

export interface GuardContext {
  home: string
  /** Every mount point (`/proc/mounts`). */
  mounts: readonly string[]
  /** Real path of the parent folder (symlinks resolved), when known. */
  realParent?: string | null
  /** Real path of `$HOME`, when it differs (`/home` → `/var/home`). */
  realHome?: string | null
}

/** Absolute path with `.`, `..` and repeated slashes resolved; null when not absolute. */
export function normalizePath(path: string): string | null {
  if (!path.startsWith('/') || path.includes('\0')) return null
  const out: string[] = []
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') out.pop()
    else out.push(part)
  }
  return `/${out.join('/')}`
}

function inside(path: string, dir: string): boolean {
  return dir === '/' ? path !== '/' : path.startsWith(`${dir}/`)
}

/** The rules on one already-normalized path. */
function check(p: string, home: string, mounts: readonly string[]): GuardReason | null {
  if (p === '/') return 'root'
  if (p === home) return 'home'
  if (!inside(p, home))
    return SYSTEM_PATHS.includes(p) || inside(home, p) ? 'system' : 'outside-home'
  if (mounts.includes(p)) return 'mount'
  if (mounts.some((m) => inside(m, p))) return 'contains-mount'
  const rel = p.slice(home.length + 1)
  if (rel === TRASH_DIR || rel.startsWith(`${TRASH_DIR}/`)) return 'trash-dir'
  if (HOME_PROTECTED.has(rel)) return 'home-protected'
  return null
}

/**
 * Why `path` must not be moved to the trash, or null when it may.
 * Only the parent is resolved: a symlink entry itself is trashed as a link.
 */
export function guardTrash(path: string, ctx: GuardContext): GuardReason | null {
  const home = normalizePath(ctx.home)
  const p = normalizePath(path)
  if (!p || !home || home === '/') return 'invalid'
  const literal = check(p, home, ctx.mounts)
  if (literal) return literal
  if (ctx.realParent) {
    const parent = normalizePath(ctx.realParent)
    if (!parent) return 'invalid'
    const base = p.slice(p.lastIndexOf('/') + 1)
    const real = parent === '/' ? `/${base}` : `${parent}/${base}`
    const realHome = ctx.realHome ? normalizePath(ctx.realHome) : null
    const viaHome = check(real, home, ctx.mounts)
    const viaRealHome = realHome && realHome !== home ? check(real, realHome, ctx.mounts) : viaHome
    if (viaHome && viaRealHome) return 'symlink'
  }
  return null
}
