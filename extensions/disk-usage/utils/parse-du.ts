/** One `du` record: size, newest mtime (with `--time`), path. */
export interface DuRecord {
  bytes: number
  mtimeMs: number | null
  path: string
}

/** Splits a NUL-separated stream into records, keeping a partial record between chunks. */
export class NulRecords {
  private rest = ''

  push(chunk: string): string[] {
    const parts = (this.rest + chunk).split('\0')
    this.rest = parts.pop() ?? ''
    return parts
  }

  end(): string[] {
    const last = this.rest
    this.rest = ''
    return last ? [last] : []
  }
}

/**
 * `SIZE\tPATH` or, with `--time --time-style=+%s`, `SIZE\tSECONDS\tPATH`.
 * The path may contain tabs and newlines (`du -0`), so only the leading fields are split.
 */
export function parseDuRecord(rec: string, withTime: boolean): DuRecord | null {
  const m = withTime ? /^(\d+)\t(\d+)\t(\/[\s\S]*)$/.exec(rec) : /^(\d+)\t(\/[\s\S]*)$/.exec(rec)
  if (!m) return null
  return withTime
    ? { bytes: Number(m[1]), mtimeMs: Number(m[2]) * 1000, path: m[3] }
    : { bytes: Number(m[1]), mtimeMs: null, path: m[2] }
}

export interface ChildSize {
  bytes: number
  mtimeMs: number | null
}

function parentOf(path: string): string {
  const i = path.lastIndexOf('/')
  return i <= 0 ? '/' : path.slice(0, i)
}

function baseName(path: string): string {
  return path === '/' ? '/' : path.slice(path.lastIndexOf('/') + 1)
}

function under(root: string, path: string): boolean {
  if (path === root) return true
  if (root === '/') return path.startsWith('/')
  return path.startsWith(`${root}/`)
}

/**
 * Multi-depth `du` output: every path under the scan root is bucketed by its parent,
 * so one scan can fill the cache for several folder levels.
 */
export class DuTree {
  /** parent path → child name → size */
  private readonly byParent = new Map<string, Map<string, ChildSize>>()
  private readonly totals = new Map<string, number>()
  /** Paths known to be directories (they have recorded children, or are the root). */
  private readonly dirs = new Set<string>()
  /** The last path du finished. */
  current: string | null = null

  constructor(readonly root: string) {
    this.dirs.add(root)
  }

  add(rec: DuRecord | null): void {
    if (!rec || !under(this.root, rec.path)) return
    this.current = rec.path
    this.totals.set(rec.path, rec.bytes)
    if (rec.path === this.root) return
    const parent = parentOf(rec.path)
    const name = baseName(rec.path)
    let kids = this.byParent.get(parent)
    if (!kids) {
      kids = new Map()
      this.byParent.set(parent, kids)
    }
    kids.set(name, { bytes: rec.bytes, mtimeMs: rec.mtimeMs })
    this.dirs.add(parent)
    // A path that appears as a parent of something else is a directory.
    if (this.byParent.has(rec.path)) this.dirs.add(rec.path)
  }

  childrenOf(path: string): Map<string, ChildSize> {
    return this.byParent.get(path) ?? new Map()
  }

  totalOf(path: string): number | null {
    return this.totals.get(path) ?? null
  }

  isDir(path: string): boolean {
    return this.dirs.has(path) || this.byParent.has(path)
  }

  /** Every folder that has at least one recorded child (for multi-folder cache). */
  folderPaths(): string[] {
    return [...this.byParent.keys()].filter((p) => under(this.root, p) || p === this.root)
  }

  /** Depth-1 view of the scan root (compat with the old DuFolder API). */
  get children(): Map<string, ChildSize> {
    return this.childrenOf(this.root)
  }

  get total(): number | null {
    return this.totalOf(this.root)
  }
}

/** @deprecated Use DuTree; kept as an alias for depth-1 callers. */
export const DuFolder = DuTree

/** `du -0 -s -B1 -- PATH…` → size per path. */
export function parseDuTotals(text: string): Map<string, number> {
  const out = new Map<string, number>()
  for (const rec of text.split('\0')) {
    const r = parseDuRecord(rec, false)
    if (r) out.set(r.path, r.bytes)
  }
  return out
}
