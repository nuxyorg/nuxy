/** Extensions that belong together, so "a.tar.gz" becomes "a (2).tar.gz". */
const COMPOUND_EXTENSIONS = ['.tar.gz', '.tar.bz2', '.tar.xz', '.tar.zst']

function splitExtension(name: string): [base: string, ext: string] {
  const lower = name.toLowerCase()
  for (const ext of COMPOUND_EXTENSIONS) {
    if (lower.endsWith(ext) && lower.length > ext.length) {
      return [name.slice(0, -ext.length), name.slice(-ext.length)]
    }
  }
  const dot = name.lastIndexOf('.')
  // A leading dot (".bashrc") is part of the name, not an extension.
  if (dot <= 0) return [name, '']
  return [name.slice(0, dot), name.slice(dot)]
}

/**
 * The file name to try on the given attempt: the name itself first, then
 * "name (2).ext", "name (3).ext", … — the browser convention for not
 * overwriting an existing download.
 */
export function candidateFileName(name: string, attempt: number): string {
  if (attempt <= 1) return name
  const [base, ext] = splitExtension(name)
  return `${base} (${attempt})${ext}`
}

/**
 * A base name (no extension) that no file in `existing` uses yet: `base`,
 * then `base (2)`, `base (3)`, … A name is taken when a file is called
 * exactly `base` or starts with `base.` (any extension, `.part` files too),
 * because yt-dlp picks the extension only while downloading.
 */
export function pickFreeBase(base: string, existing: readonly string[]): string {
  for (let attempt = 1; ; attempt++) {
    const candidate = attempt === 1 ? base : `${base} (${attempt})`
    const taken = existing.some((name) => name === candidate || name.startsWith(`${candidate}.`))
    if (!taken) return candidate
  }
}
