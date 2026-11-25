import type { AppSource, DesktopApp } from '../types.ts'

export function detectSource(desktopPath: string, home: string): AppSource {
  if (desktopPath.includes('/snapd/desktop/applications/')) return 'snap'
  if (desktopPath.includes('/flatpak/')) return 'flatpak'
  if (
    (home && desktopPath.startsWith(`${home}/.local/share/applications/`)) ||
    desktopPath.includes('/.local/share/applications/')
  ) {
    return 'user'
  }
  return 'system'
}

/** Pick Name[locale] with lang_REGION → locale → lang → plain Name= fallback. */
export function localizedValue(map: Map<string, string>, locale: string): string | null {
  const [lang, region] = locale.split(/[-_]/)
  const keys = region ? [`${lang}_${region.toUpperCase()}`, locale, lang] : [lang]
  for (const k of keys) {
    const v = map.get(k)
    if (v) return v
  }
  return map.get('') ?? null
}

function parseLocalizedKeys(text: string, baseKey: string): Map<string, string> {
  const values = new Map<string, string>()
  const re = new RegExp(`^${baseKey}(?:\\[([^\\]]+)\\])?\\s*=\\s*(.+)$`)
  let inEntry = false
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (line.startsWith('[')) {
      inEntry = line === '[Desktop Entry]'
      continue
    }
    if (!inEntry) continue
    const m = re.exec(line)
    if (m) values.set(m[1] ?? '', m[2].trim())
  }
  return values
}

function entryField(text: string, key: string): string | null {
  let inEntry = false
  const re = new RegExp(`^${key}\\s*=\\s*(.*)$`)
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (line.startsWith('[')) {
      inEntry = line === '[Desktop Entry]'
      continue
    }
    if (!inEntry) continue
    const m = re.exec(line)
    if (m) return m[1].trim()
  }
  return null
}

function truthy(value: string | null): boolean {
  return value?.toLowerCase() === 'true'
}

function basenameId(desktopPath: string): string {
  const base = desktopPath.split('/').pop() ?? ''
  return base.replace(/\.desktop$/i, '')
}

/**
 * Parses a `.desktop` file into a `DesktopApp`, or null when it should not appear
 * in a launcher (non-Application, NoDisplay, Hidden).
 */
export function parseDesktopEntry(
  text: string,
  desktopPath: string,
  locale: string,
  home = ''
): DesktopApp | null {
  const type = entryField(text, 'Type') ?? 'Application'
  if (type !== 'Application') return null
  if (truthy(entryField(text, 'NoDisplay')) || truthy(entryField(text, 'Hidden'))) return null

  const name = localizedValue(parseLocalizedKeys(text, 'Name'), locale)
  if (!name) return null

  const genericName = localizedValue(parseLocalizedKeys(text, 'GenericName'), locale)
  const icon = entryField(text, 'Icon')
  const categoriesRaw = entryField(text, 'Categories') ?? ''
  const categories = categoriesRaw
    .split(';')
    .map((c) => c.trim())
    .filter(Boolean)
  const flatpakId = entryField(text, 'X-Flatpak')
  const source: AppSource = detectSource(desktopPath, home)
  const id = basenameId(desktopPath)
  if (!id) return null

  return {
    id,
    name,
    genericName,
    categories,
    icon,
    desktopPath,
    source,
    flatpakId: flatpakId || (source === 'flatpak' ? id : null),
  }
}
