import type { ProbeContext } from './candidates/types.ts'
import { parseFindMtimes, parseNulPaths } from './parse-find.ts'

const DAY_MS = 86_400_000
/** Both finds share this limit (the probe limit of `node-modules` / `rust-target`). */
export const PROJECT_SCAN_SECS = 30
/** How deep the project search goes under `$HOME`. */
const SEARCH_DEPTH = '8'
/** How deep the source-file walk of each project goes. */
const SOURCE_DEPTH = '6'

/** A `node_modules` or `target` folder whose project nobody touched lately. */
export interface StaleDir {
  path: string
  /** The folder that holds it. */
  project: string
  /** Newest source file of the project (or of a project around it), epoch ms. */
  newestMs: number | null
}

export interface ProjectDirs {
  nodeModules: StaleDir[]
  targets: StaleDir[]
}

function parentOf(path: string): string {
  const i = path.lastIndexOf('/')
  return i <= 0 ? '/' : path.slice(0, i)
}

/** Every proper ancestor of `path`, nearest first (`/a/b/c` → `/a/b`, `/a`). */
function* ancestors(path: string): Generator<string> {
  for (let i = path.lastIndexOf('/'); i > 0; i = path.lastIndexOf('/', i - 1))
    yield path.slice(0, i)
}

/**
 * Which build folders are stale. A project is judged by its own sources (never by the
 * build folder's mtime, which `npm install` refreshes), and a project inside a more
 * active one (a workspace package of a monorepo) takes the newer date.
 */
export function staleDirs(
  dirs: readonly string[],
  mtimes: ReadonlyArray<{ path: string; mtimeMs: number }>,
  cutoffMs: number
): StaleDir[] {
  const dirSet = new Set(dirs)
  const newest = new Map<string, number | null>()
  for (const d of dirs) newest.set(parentOf(d), null)
  for (const f of mtimes) {
    const up = [...ancestors(f.path)]
    // Files inside a build folder say nothing about the project.
    if (up.some((a) => dirSet.has(a))) continue
    for (const a of up) {
      if (!newest.has(a)) continue
      const cur = newest.get(a) ?? null
      if (cur === null || f.mtimeMs > cur) newest.set(a, f.mtimeMs)
    }
  }
  const out: StaleDir[] = []
  for (const path of dirs) {
    const project = parentOf(path)
    let best = newest.get(project) ?? null
    for (const a of ancestors(project)) {
      const n = newest.get(a)
      if (n !== undefined && n !== null && (best === null || n > best)) best = n
    }
    if (best === null || best < cutoffMs) out.push({ path, project, newestMs: best })
  }
  return out
}

/** Drops roots that sit inside another root (one find walks both). */
function outermost(paths: string[]): string[] {
  const set = new Set(paths)
  return paths.filter((p) => ![...ancestors(p)].some((a) => set.has(a)))
}

/**
 * One shared scan for the `node-modules` and `rust-target` candidates: a `find` for the
 * build folders under `$HOME`, then one for the source files of their projects.
 */
export function createProjectScanner(
  ctx: Pick<ProbeContext, 'home' | 'now' | 'staleDays' | 'run'>
): () => Promise<ProjectDirs | null> {
  let pending: Promise<ProjectDirs | null> | null = null

  async function scan(): Promise<ProjectDirs | null> {
    const found = await ctx.run(
      'find',
      [
        ctx.home,
        '-xdev',
        '-maxdepth',
        SEARCH_DEPTH,
        '-name',
        '.*',
        '-prune',
        '-o',
        '-type',
        'd',
        '(',
        '-name',
        'node_modules',
        '-o',
        '-name',
        'target',
        ')',
        '-prune',
        '-print0',
      ],
      PROJECT_SCAN_SECS
    )
    if (!found.ok || (found.code !== 0 && found.code !== 1)) return null
    // `$HOME/node_modules` would make every project part of one "project".
    const dirs = parseNulPaths(found.stdout).filter((d) => parentOf(d) !== ctx.home)
    if (dirs.length === 0) return { nodeModules: [], targets: [] }

    const roots = outermost([...new Set(dirs.map(parentOf))])
    const sources = await ctx.run(
      'find',
      [
        ...roots,
        '-xdev',
        '-maxdepth',
        SOURCE_DEPTH,
        '(',
        '-name',
        'node_modules',
        '-o',
        '-name',
        'target',
        '-o',
        '-name',
        '.*',
        ')',
        '-prune',
        '-o',
        '-type',
        'f',
        '-printf',
        '%T@\\t%p\\0',
      ],
      PROJECT_SCAN_SECS
    )
    // Without the sources' dates every project would look stale: better none at all.
    if (!sources.ok || (sources.code !== 0 && sources.code !== 1)) return null
    const stale = staleDirs(dirs, parseFindMtimes(sources.stdout), ctx.now - ctx.staleDays * DAY_MS)
    const named = (name: string) => stale.filter((s) => s.path.endsWith(`/${name}`))
    return { nodeModules: named('node_modules'), targets: named('target') }
  }

  return () => (pending ??= scan())
}
