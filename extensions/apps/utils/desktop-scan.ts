import type { DirEntry, ReadManyEntry } from '@nuxyorg/core'
import type { DesktopApp } from '../types.ts'
import { detectSource, parseDesktopEntry } from './desktop-parse.ts'

export { detectSource }

/** `core.fs.readMany` accepts at most this many paths per call. */
export const READ_MANY_CHUNK = 4096
const DESKTOP_MAX_BYTES = 16 * 1024

export interface ScanFs {
  readDir(path: string): Promise<DirEntry[]>
  readMany(paths: string[], opts?: { maxBytes?: number }): Promise<ReadManyEntry[]>
}

/** High-priority first: user overrides system / Flatpak / Snap. */
export function applicationDirs(home: string): string[] {
  return [
    `${home}/.local/share/applications`,
    `${home}/.local/share/flatpak/exports/share/applications`,
    '/var/lib/flatpak/exports/share/applications',
    '/usr/local/share/applications',
    '/usr/share/applications',
    '/var/lib/snapd/desktop/applications',
  ]
}

/** Keeps the first app for each id (caller must pass higher-priority entries first). */
export function mergeById(apps: DesktopApp[]): DesktopApp[] {
  const seen = new Set<string>()
  const out: DesktopApp[] = []
  for (const app of apps) {
    if (seen.has(app.id)) continue
    seen.add(app.id)
    out.push(app)
  }
  return out
}

async function listDesktopPaths(fs: ScanFs, dirs: string[]): Promise<string[]> {
  const paths: string[] = []
  for (const dir of dirs) {
    let entries: DirEntry[]
    try {
      entries = await fs.readDir(dir)
    } catch {
      continue
    }
    for (const e of entries) {
      if (e.isDir || !e.name.endsWith('.desktop')) continue
      paths.push(`${dir}/${e.name}`)
    }
  }
  return paths
}

async function readAll(fs: ScanFs, paths: string[]): Promise<ReadManyEntry[]> {
  const out: ReadManyEntry[] = []
  for (let i = 0; i < paths.length; i += READ_MANY_CHUNK) {
    const chunk = paths.slice(i, i + READ_MANY_CHUNK)
    const entries = await fs.readMany(chunk, { maxBytes: DESKTOP_MAX_BYTES })
    out.push(...entries)
  }
  return out
}

export async function scanDesktopApps(
  fs: ScanFs,
  opts: { dirs: string[]; home: string; locale: string }
): Promise<DesktopApp[]> {
  const paths = await listDesktopPaths(fs, opts.dirs)
  if (paths.length === 0) return []
  const entries = await readAll(fs, paths)
  const apps: DesktopApp[] = []
  for (const entry of entries) {
    if (!entry.content) continue
    const app = parseDesktopEntry(entry.content, entry.path, opts.locale, opts.home)
    if (app) apps.push(app)
  }
  return mergeById(apps)
}
