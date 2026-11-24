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

/** Children of one folder (depth 1) and its total, as `du --max-depth=1` finishes them. */
export class DuFolder {
  readonly children = new Map<string, ChildSize>()
  total: number | null = null
  /** The last path du finished. */
  current: string | null = null
  private readonly prefix: string

  constructor(readonly root: string) {
    this.prefix = root === '/' ? '/' : `${root}/`
  }

  add(rec: DuRecord | null): void {
    if (!rec) return
    if (rec.path === this.root) {
      this.total = rec.bytes
      this.current = rec.path
      return
    }
    if (!rec.path.startsWith(this.prefix)) return
    const name = rec.path.slice(this.prefix.length)
    if (!name || name.includes('/')) return
    this.children.set(name, { bytes: rec.bytes, mtimeMs: rec.mtimeMs })
    this.current = rec.path
  }
}

/** `du -0 -s -B1 -- PATH…` → size per path. */
export function parseDuTotals(text: string): Map<string, number> {
  const out = new Map<string, number>()
  for (const rec of text.split('\0')) {
    const r = parseDuRecord(rec, false)
    if (r) out.set(r.path, r.bytes)
  }
  return out
}
