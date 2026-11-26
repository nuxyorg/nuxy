// cspell:words libpod snapd
import type { GroupRef } from '../types.ts'

/** The cgroup path: the unified (`0::`) line, else the `name=systemd` v1 line. */
export function cgroupPath(text: string): string {
  let unified: string | null = null
  let v1: string | null = null
  for (const line of text.split('\n')) {
    const m = /^\d+:([^:]*):(.*)$/.exec(line.trim())
    if (!m) continue
    if (m[1] === '') unified = m[2]
    else if (m[1] === 'name=systemd') v1 = m[2]
  }
  if (unified && unified !== '/') return unified
  return v1 ?? unified ?? ''
}

/** Launchers that prefix the app id in `app-<launcher>-<id>-<random>.scope`. */
const LAUNCHERS = new Set(['gnome', 'flatpak', 'kde', 'cosmic', 'xfce', 'lxqt', 'mate'])

function unescapeUnit(s: string): string {
  return s.replace(/\\x([0-9a-fA-F]{2})/g, (_, hex: string) =>
    String.fromCharCode(parseInt(hex, 16))
  )
}

/**
 * The desktop app id of a systemd unit name, following the XDG / systemd convention
 * `app[-<launcher>]-<id>-<random>.scope` and `app[-<launcher>]-<id>@<random>.service`
 * (GNOME, KDE, Flatpak), plus Snap's `snap.<name>.<app>-<uuid>.scope`. Terminal surfaces and
 * other transient scopes are not apps: null.
 */
export function appIdOfUnit(unit: string): string | null {
  const snap = /^snap\.([^.]+)\.[^.]+-[0-9a-f-]+\.scope$/.exec(unit)
  if (snap) return snap[1]
  const m = /^app-(.+)\.(scope|service)$/.exec(unit)
  if (!m) return null
  // Split before unescaping: a dash inside the id is escaped (`\x2d`), a separator is not.
  let body = m[1]
  if (m[2] === 'service') body = body.split('@')[0]
  const parts = body.split('-').filter(Boolean)
  if (parts.includes('transient')) return null
  if (m[2] === 'scope' && parts.length > 1) parts.pop()
  if (parts.length > 1 && LAUNCHERS.has(parts[0])) parts.shift()
  const id = unescapeUnit(parts.join('-'))
  return id || null
}

const CONTAINER = /^(docker|libpod)-([0-9a-f]{12,64})\.scope$/

/**
 * Which app a process belongs to, from `/proc/<pid>/cgroup`:
 * 1. kernel threads (PID 2 and its children);
 * 2. a Docker / Podman container;
 * 3. the app scope (or `.service`) GNOME, KDE, Flatpak and Snap start each app in;
 * 4. a systemd service;
 * 5. else the executable name (terminal-launched processes, login sessions).
 */
export function groupOf(
  cgroupText: string,
  proc: { pid: number; ppid: number; comm: string }
): GroupRef {
  if (proc.pid === 2 || proc.ppid === 2) {
    return {
      key: 'kernel',
      kind: 'kernel',
      id: 'kernel',
      unit: null,
      container: null,
      system: true,
    }
  }
  const segments = cgroupPath(cgroupText).split('/').filter(Boolean)
  for (const s of segments) {
    const c = CONTAINER.exec(s)
    if (c) {
      const short = c[2].slice(0, 12)
      return {
        key: `container:${short}`,
        kind: 'container',
        id: short,
        unit: null,
        container: { runtime: c[1] === 'docker' ? 'docker' : 'podman', id: c[2], name: short },
        system: false,
      }
    }
  }
  const managerAt = segments.findIndex((s) => /^user@\d+\.service$/.test(s))
  const user = managerAt >= 0
  // Under the user manager, its own init.scope, session.slice and the GNOME session manager
  // belong to the desktop; outside it, everything (system.slice, session-N.scope) is system.
  const system =
    !user ||
    segments
      .slice(managerAt + 1)
      .some((s) => s === 'init.scope' || s === 'session.slice' || s.startsWith('gnome-session'))
  for (let i = segments.length - 1; i >= 0; i--) {
    const s = segments[i]
    if (/^user@\d+\.service$/.test(s)) break
    if (!s.endsWith('.scope') && !s.endsWith('.service')) continue
    const app = appIdOfUnit(s)
    if (app) {
      return {
        key: `app:${app}`,
        kind: 'app',
        id: app,
        unit: { name: s, user },
        container: null,
        system: false,
      }
    }
    if (s.endsWith('.service')) {
      return {
        key: `service:${s}`,
        kind: 'service',
        id: s,
        unit: { name: s, user },
        container: null,
        system,
      }
    }
    break
  }
  return {
    key: `exe:${proc.comm}`,
    kind: 'exe',
    id: proc.comm,
    unit: null,
    container: null,
    system,
  }
}

/** `Name=` of the `[Desktop Entry]` group, localized (`Name[tr]`) when available. */
export function parseDesktopName(text: string, locale: string): string | null {
  const names = new Map<string, string>()
  let inEntry = false
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (line.startsWith('[')) {
      inEntry = line === '[Desktop Entry]'
      continue
    }
    if (!inEntry) continue
    const m = /^Name(?:\[([^\]]+)\])?\s*=\s*(.+)$/.exec(line)
    if (m) names.set(m[1] ?? '', m[2].trim())
  }
  const [lang, region] = locale.split(/[-_]/)
  const keys = region ? [`${lang}_${region.toUpperCase()}`, locale, lang] : [lang]
  for (const k of keys) {
    const v = names.get(k)
    if (v) return v
  }
  return names.get('') ?? null
}

/** Where the `.desktop` file of an app id can be: system, user, Flatpak and Snap. */
export function desktopCandidates(id: string, home: string): string[] {
  if (!/^[A-Za-z0-9][\w.-]*$/.test(id)) return []
  const file = `${id}.desktop`
  return [
    `/usr/share/applications/${file}`,
    `/usr/local/share/applications/${file}`,
    `${home}/.local/share/applications/${file}`,
    `/var/lib/flatpak/exports/share/applications/${file}`,
    `${home}/.local/share/flatpak/exports/share/applications/${file}`,
    `/var/lib/snapd/desktop/applications/${id}_${file}`,
  ]
}

/** A readable name for an id without a desktop file: `org.qbittorrent.qBittorrent` → `qBittorrent`. */
export function prettyAppName(id: string): string {
  const base = id.replace(/\.(service|scope)$/, '').replace(/@.*$/, '')
  const dot = base.lastIndexOf('.')
  return dot >= 0 && dot < base.length - 1 ? base.slice(dot + 1) : base
}
