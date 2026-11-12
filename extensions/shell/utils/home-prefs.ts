/* cspell:ignore prefs unhides */
/** Per-user home page layout: pinned tools (in order) and tools hidden from home. */
export interface HomePrefs {
  pinned: string[]
  hidden: string[]
}

/** Home-related shell settings (`settings.json`). */
export interface HomeSettings {
  showHidden: boolean
  homeGlance: boolean
  /** Main screen width follows its content (MIN_AUTO_WIDTH…windowWidth). */
  homeAutoWidth: boolean
  /** Glance sources (extension ids) turned off in Settings → "Glance shows". */
  glanceHidden: string[]
  /** Glance source order (extension ids); unlisted sources follow in their own order. */
  glanceOrder: string[]
}

export const DEFAULT_HOME_SETTINGS: HomeSettings = {
  showHidden: false,
  homeGlance: true,
  homeAutoWidth: true,
  glanceHidden: [],
  glanceOrder: [],
}

/** Unique non-empty strings from untrusted input (anything else → []). */
export function idList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return [...new Set(value.filter((v): v is string => typeof v === 'string' && v.length > 0))]
}

/** Coerces untrusted input (storage file, IPC payload) into a valid `HomePrefs`. */
export function sanitizeHomePrefs(value: unknown): HomePrefs {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { pinned: [], hidden: [] }
  }
  const v = value as { pinned?: unknown; hidden?: unknown }
  return { pinned: idList(v.pinned), hidden: idList(v.hidden) }
}

/** Pins (appending) or unpins a tool. Pinning a hidden tool also unhides it. */
export function togglePinned(prefs: HomePrefs, id: string): HomePrefs {
  if (prefs.pinned.includes(id)) {
    return { ...prefs, pinned: prefs.pinned.filter((p) => p !== id) }
  }
  return { pinned: [...prefs.pinned, id], hidden: prefs.hidden.filter((h) => h !== id) }
}

/** Moves a pinned tool one slot up (-1) or down (+1); no-op at the edges. */
export function movePinned(prefs: HomePrefs, id: string, delta: -1 | 1): HomePrefs {
  const from = prefs.pinned.indexOf(id)
  const to = from + delta
  if (from < 0 || to < 0 || to >= prefs.pinned.length) return prefs
  const pinned = [...prefs.pinned]
  ;[pinned[from], pinned[to]] = [pinned[to], pinned[from]]
  return { ...prefs, pinned }
}

/** Hides a tool from home (also unpinning it) or shows it again. */
export function toggleHidden(prefs: HomePrefs, id: string): HomePrefs {
  if (prefs.hidden.includes(id)) {
    return { ...prefs, hidden: prefs.hidden.filter((h) => h !== id) }
  }
  return { pinned: prefs.pinned.filter((p) => p !== id), hidden: [...prefs.hidden, id] }
}
