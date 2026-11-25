import type { Entry, Scanner } from '../types.ts'
import { topBySize } from './parse-find.ts'

/** A cached scan younger than this is shown without rescanning (Ctrl+R forces one). */
export const FRESH_MS = 10 * 60_000
/** Older cached scans are dropped. */
export const MAX_AGE_MS = 7 * 86_400_000

const FILE = 'scans.json'

export interface CachedScan {
  at: number
  path: string
  scanner: Scanner
  total: number | null
  elapsedMs: number
  partial: boolean
  entries: Entry[]
}

interface CacheFile {
  folders: Record<string, CachedScan>
}

export interface CacheStore {
  read: <T>(file: string) => Promise<T | null>
  write: <T>(file: string, data: T) => Promise<void>
}

function related(a: string, b: string): boolean {
  const inside = (p: string, dir: string) => (dir === '/' ? p !== '/' : p.startsWith(`${dir}/`))
  return a === b || inside(a, b) || inside(b, a)
}

/** The last scan per folder (`core.storage`), for an instant first view. */
export class ScanCache {
  private data: CacheFile | null = null
  private readonly maxFolders: number
  private readonly maxEntries: number

  constructor(
    private readonly store: CacheStore,
    opts: { maxFolders?: number; maxEntries?: number } = {}
  ) {
    this.maxFolders = opts.maxFolders ?? 200
    this.maxEntries = opts.maxEntries ?? 300
  }

  static isFresh(scan: CachedScan, now: number): boolean {
    return now - scan.at < FRESH_MS
  }

  private async load(): Promise<CacheFile> {
    if (this.data) return this.data
    let raw: CacheFile | null = null
    try {
      raw = await this.store.read<CacheFile>(FILE)
    } catch {
      raw = null
    }
    this.data = raw && typeof raw.folders === 'object' && raw.folders ? raw : { folders: {} }
    return this.data
  }

  private async save(): Promise<void> {
    if (!this.data) return
    try {
      await this.store.write(FILE, this.data)
    } catch {
      // A cache that cannot be written is only slower.
    }
  }

  async get(path: string, now: number): Promise<CachedScan | null> {
    const data = await this.load()
    const hit = data.folders[path]
    if (!hit) return null
    if (now - hit.at > MAX_AGE_MS) {
      delete data.folders[path]
      return null
    }
    return hit
  }

  async put(scan: CachedScan): Promise<void> {
    const data = await this.load()
    data.folders[scan.path] = { ...scan, entries: topBySize(scan.entries, this.maxEntries) }
    const paths = Object.keys(data.folders).sort((a, b) => data.folders[b].at - data.folders[a].at)
    for (const p of paths.slice(this.maxFolders)) delete data.folders[p]
    await this.save()
  }

  /** Something under `path` changed: forget it, its parents and its children. */
  async invalidate(path: string): Promise<void> {
    const data = await this.load()
    let changed = false
    for (const p of Object.keys(data.folders)) {
      if (related(p, path)) {
        delete data.folders[p]
        changed = true
      }
    }
    if (changed) await this.save()
  }
}
