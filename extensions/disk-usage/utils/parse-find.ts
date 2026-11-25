export interface FoundFile {
  path: string
  bytes: number
  mtimeMs: number
}

/** One `find -printf '%s\t%T@\t%p\0'` record. */
export function parseFindFile(rec: string): FoundFile | null {
  const m = /^(\d+)\t(\d+(?:\.\d+)?)\t(\/[\s\S]*)$/.exec(rec)
  if (!m) return null
  return { path: m[3], bytes: Number(m[1]), mtimeMs: Math.round(Number(m[2]) * 1000) }
}

export function parseFindFiles(text: string): FoundFile[] {
  return text
    .split('\0')
    .map(parseFindFile)
    .filter((f): f is FoundFile => f !== null)
}

/** The `n` biggest, biggest first. Unknown sizes (`null`) sort after known ones. */
export function topBySize<T extends { bytes: number | null }>(list: readonly T[], n: number): T[] {
  return [...list].sort((a, b) => (b.bytes ?? -1) - (a.bytes ?? -1)).slice(0, n)
}

/** `find -printf '%T@\t%p\0'` → path and mtime. */
export function parseFindMtimes(text: string): Array<{ path: string; mtimeMs: number }> {
  const out: Array<{ path: string; mtimeMs: number }> = []
  for (const rec of text.split('\0')) {
    const m = /^(\d+(?:\.\d+)?)\t(\/[\s\S]*)$/.exec(rec)
    if (m) out.push({ path: m[2], mtimeMs: Math.round(Number(m[1]) * 1000) })
  }
  return out
}

/** `find -print0` → paths. */
export function parseNulPaths(text: string): string[] {
  return text.split('\0').filter((p) => p.startsWith('/'))
}
