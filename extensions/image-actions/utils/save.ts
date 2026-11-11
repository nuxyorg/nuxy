const pad = (n: number, len = 2): string => String(n).padStart(len, '0')

/** `YYYY-MM-DD_HHMMSS` in local time. */
export function formatTimestamp(date: Date): string {
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  )
}

/** Folder (inside the user's Pictures directory) images are saved to. */
export function saveDir(picturesDir: string): string {
  return `${picturesDir.replace(/\/+$/, '')}/Nuxy`
}

export function savePath(picturesDir: string, date: Date, ext: string): string {
  return `${saveDir(picturesDir)}/${formatTimestamp(date)}.${ext}`
}

/** `a.png` → `a-2.png` → `a-3.png` … until `exists` says the name is free. */
export async function uniquePath(
  path: string,
  exists: (p: string) => Promise<boolean>
): Promise<string> {
  if (!(await exists(path))) return path
  const dot = path.lastIndexOf('.')
  const base = dot > path.lastIndexOf('/') ? path.slice(0, dot) : path
  const ext = dot > path.lastIndexOf('/') ? path.slice(dot) : ''
  for (let i = 2; i < 1000; i++) {
    const candidate = `${base}-${i}${ext}`
    if (!(await exists(candidate))) return candidate
  }
  return `${base}-${Date.now()}${ext}`
}
