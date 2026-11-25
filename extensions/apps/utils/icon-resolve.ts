/** Freedesktop icon lookup: active theme (+ Inherits), then hicolor / pixmaps. */

/** Prefer mid sizes used in the list leading slot (32px), then scalable. */
const ICON_SIZES = [
  '48x48',
  '64x64',
  '32x32',
  'scalable',
  '128x128',
  '16',
  '32',
  '64',
  '128',
  '256',
] as const

const ICON_EXTS = ['png', 'svg', 'webp'] as const

/** Fallback themes when the desktop theme is unknown. */
const FALLBACK_THEMES = ['Adwaita', 'breeze', 'Papirus', 'Papirus-Dark', 'Tango'] as const

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  svg: 'image/svg+xml',
  webp: 'image/webp',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
}

/** Named icons must be a single path segment (no `/` or `..`). */
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/

export interface IconFs {
  fileExists(path: string): Promise<boolean>
  readFile?(path: string): Promise<string>
  readFileBinary?(path: string): Promise<Uint8Array>
}

function stripExt(name: string): string {
  return name.replace(/\.(png|svg|xpm|jpg|jpeg|webp|gif)$/i, '')
}

export function themeRoots(home: string): string[] {
  return [
    `${home}/.local/share/icons`,
    `${home}/.icons`,
    `${home}/.local/share/flatpak/exports/share/icons`,
    '/var/lib/flatpak/exports/share/icons',
    '/usr/local/share/icons',
    '/usr/share/icons',
  ]
}

/** `gsettings get org.gnome.desktop.interface icon-theme` → theme id. */
export function parseGsettingsTheme(stdout: string): string | null {
  const m = /^['"]([^'"]+)['"]\s*$/.exec(stdout.trim())
  return m?.[1] || null
}

/** `Inherits=` from an `index.theme` file. */
export function parseInherits(indexThemeText: string): string[] {
  for (const raw of indexThemeText.split('\n')) {
    const m = /^Inherits\s*=\s*(.+)$/i.exec(raw.trim())
    if (!m) continue
    return m[1]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  }
  return []
}

/** Active theme first, then its inherits, then common fallbacks, then hicolor. */
export function themeOrder(active: string | null, inherits: string[] = []): string[] {
  const out: string[] = []
  const add = (t: string) => {
    if (t && !out.includes(t)) out.push(t)
  }
  if (active) add(active)
  for (const t of inherits) add(t)
  for (const t of FALLBACK_THEMES) add(t)
  add('hicolor')
  return out
}

export interface IconCandidateOpts {
  /** Theme ids in preference order (active → inherits → hicolor). */
  themes?: string[]
}

/** Candidate files for an `Icon=` value, highest preference first. */
export function iconCandidates(icon: string, home: string, opts: IconCandidateOpts = {}): string[] {
  const raw = icon.trim()
  if (!raw) return []
  if (raw.startsWith('/')) return [raw]

  const baseName = stripExt(raw)
  if (!SAFE_NAME.test(baseName)) return []

  const names = [baseName]
  const lower = baseName.toLowerCase()
  if (lower !== baseName) names.push(lower)

  const themes = opts.themes?.length ? opts.themes : themeOrder(null)
  const out: string[] = []
  const seen = new Set<string>()
  const add = (path: string) => {
    if (seen.has(path)) return
    seen.add(path)
    out.push(path)
  }

  for (const root of themeRoots(home)) {
    for (const theme of themes) {
      for (const size of ICON_SIZES) {
        for (const name of names) {
          for (const ext of ICON_EXTS) {
            // hicolor-style: theme/48x48/apps/name.png
            add(`${root}/${theme}/${size}/apps/${name}.${ext}`)
            // monoc / YAMIS-style: theme/apps/scalable/name.svg
            add(`${root}/${theme}/apps/${size}/${name}.${ext}`)
          }
        }
      }
    }
  }

  for (const pix of [
    `${home}/.local/share/pixmaps`,
    '/usr/local/share/pixmaps',
    '/usr/share/pixmaps',
  ]) {
    for (const name of names) {
      for (const ext of ICON_EXTS) add(`${pix}/${name}.${ext}`)
    }
  }

  return out
}

export function mimeForIconPath(path: string): string | null {
  const base = path.split('/').pop() ?? ''
  const dot = base.lastIndexOf('.')
  if (dot <= 0) return null
  return MIME_BY_EXT[base.slice(dot + 1).toLowerCase()] ?? null
}

/** First existing candidate path, or null. */
export async function resolveIconPath(
  fs: IconFs,
  icon: string | null | undefined,
  home: string,
  themes?: string[]
): Promise<string | null> {
  if (!icon) return null
  for (const path of iconCandidates(icon, home, { themes })) {
    try {
      if (await fs.fileExists(path)) return path
    } catch {
      // skip
    }
  }
  return null
}

/**
 * Resolve the desktop icon theme: gsettings → index.theme Inherits → fallbacks.
 */
export async function resolveThemeOrder(
  fs: IconFs,
  home: string,
  gsettingsStdout: string | null
): Promise<string[]> {
  const active = gsettingsStdout ? parseGsettingsTheme(gsettingsStdout) : null
  let inherits: string[] = []
  if (active && fs.readFile) {
    for (const root of themeRoots(home)) {
      const indexPath = `${root}/${active}/index.theme`
      try {
        if (!(await fs.fileExists(indexPath))) continue
        inherits = parseInherits(await fs.readFile(indexPath))
        break
      } catch {
        // try next root
      }
    }
  }
  return themeOrder(active, inherits)
}

export function bytesToDataUrl(bytes: Uint8Array, mime: string): string {
  const b64 = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64')
  return `data:${mime};base64,${b64}`
}

/** Max icon payload we will inline (keeps list IPC light). */
export const ICON_MAX_BYTES = 512 * 1024

export async function loadIconDataUrl(fs: IconFs, path: string): Promise<string | null> {
  const mime = mimeForIconPath(path)
  if (!mime || !fs.readFileBinary) return null
  try {
    const bytes = await fs.readFileBinary(path)
    if (!bytes.length || bytes.length > ICON_MAX_BYTES) return null
    return bytesToDataUrl(bytes, mime)
  } catch {
    return null
  }
}
