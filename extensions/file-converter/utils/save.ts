/** `a.png` → `a-2.png` → `a-3.png` … until `exists` says the name is free. */
export async function uniquePath(
  path: string,
  exists: (p: string) => Promise<boolean>
): Promise<string> {
  if (!(await exists(path))) return path
  const slash = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  const dot = path.lastIndexOf('.')
  const base = dot > slash ? path.slice(0, dot) : path
  const ext = dot > slash ? path.slice(dot) : ''
  for (let i = 2; i < 1000; i++) {
    const candidate = `${base}-${i}${ext}`
    if (!(await exists(candidate))) return candidate
  }
  return `${base}-${Date.now()}${ext}`
}

/** Directory containing `path`, or '' when there is none. */
export function dirnameOf(path: string): string {
  const normalized = path.replace(/\\/g, '/')
  const i = normalized.lastIndexOf('/')
  return i <= 0 ? '' : normalized.slice(0, i)
}

/** Basename of `path`. */
export function basenameOf(path: string): string {
  const normalized = path.replace(/\\/g, '/')
  const i = normalized.lastIndexOf('/')
  return i < 0 ? normalized : normalized.slice(i + 1)
}

/** `photo.png` + `jpg` → `photo.jpg` (same directory). */
export function siblingOutputPath(inputPath: string, ext: string): string {
  const dir = dirnameOf(inputPath)
  const base = basenameOf(inputPath)
  const dot = base.lastIndexOf('.')
  const stem = dot > 0 ? base.slice(0, dot) : base
  const name = `${stem}.${ext.replace(/^\./, '')}`
  return dir ? `${dir}/${name}` : name
}
