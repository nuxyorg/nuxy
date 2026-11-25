function expandPathCandidate(raw: string, homedir: string): string | null {
  let candidate = raw.trim()
  if (!candidate) return null

  if (candidate.startsWith('file:')) {
    try {
      const url = new URL(candidate)
      if (url.protocol !== 'file:') return null
      candidate = decodeURIComponent(url.pathname)
      if (/^\/[A-Za-z]:\//.test(candidate)) candidate = candidate.slice(1)
    } catch {
      return null
    }
  } else if (candidate.startsWith('~/') || candidate === '~') {
    const home = homedir.replace(/\/+$/, '')
    candidate = candidate === '~' ? home : `${home}${candidate.slice(1)}`
  }

  if (!(candidate.startsWith('/') || /^[A-Za-z]:[\\/]/.test(candidate))) return null
  return candidate
}

/**
 * Turn clipboard text into a single absolute filesystem path, or null when it
 * is not a lone path (absolute, `~/…`, or `file://…`).
 */
export function parsePathFromText(text: string, homedir: string): string | null {
  const raw = text.replace(/^\uFEFF/, '').trim()
  if (!raw) return null
  // Only a single line — pasted prose must not become a "path".
  if (/[\r\n]/.test(raw)) return null
  return expandPathCandidate(raw, homedir)
}

/**
 * One path per line (absolute / `~/` / `file://`). Empty when the text is not
 * a pure path list (any non-path line → []).
 */
export function parsePathsFromText(text: string, homedir: string): string[] {
  const raw = text.replace(/^\uFEFF/, '').trim()
  if (!raw) return []
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
  if (lines.length === 0) return []
  const paths: string[] = []
  for (const line of lines) {
    const p = expandPathCandidate(line, homedir)
    if (!p) return []
    paths.push(p)
  }
  return paths
}

/** Prefer the first existing path from a file-manager copy. */
export function pickExistingPath(
  paths: string[],
  exists: (p: string) => boolean | Promise<boolean>
): Promise<string | null> {
  return (async () => {
    for (const p of paths) {
      if (!p) continue
      if (await exists(p)) return p
    }
    return null
  })()
}

/** Every clipboard path that still exists, in order. */
export async function pickExistingPaths(
  paths: string[],
  exists: (p: string) => boolean | Promise<boolean>
): Promise<string[]> {
  const out: string[] = []
  for (const p of paths) {
    if (!p) continue
    if (await exists(p)) out.push(p)
  }
  return out
}

/** Merge path lists without duplicates (first occurrence wins). */
export function mergePaths(base: string[], extra: string[]): string[] {
  const seen = new Set(base)
  const out = [...base]
  for (const p of extra) {
    if (!p || seen.has(p)) continue
    seen.add(p)
    out.push(p)
  }
  return out
}
