import type { DirEntry, ReadManyEntry } from '@nuxyorg/core'

export interface HealthFs {
  readDir(path: string): Promise<DirEntry[]>
  readMany(paths: string[], opts?: { maxBytes?: number }): Promise<ReadManyEntry[]>
}

export function contentMap(entries: ReadManyEntry[]): Map<string, string | null> {
  const m = new Map<string, string | null>()
  for (const e of entries) {
    m.set(e.path, e.error ? null : (e.content ?? null))
  }
  return m
}

export async function safeReadDir(fs: HealthFs, path: string): Promise<DirEntry[]> {
  try {
    return await fs.readDir(path)
  } catch {
    return []
  }
}

export async function readManyMap(
  fs: HealthFs,
  paths: string[],
  maxBytes = 64 * 1024
): Promise<Map<string, string | null>> {
  if (paths.length === 0) return new Map()
  const entries = await fs.readMany(paths, { maxBytes })
  return contentMap(entries)
}
