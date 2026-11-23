import type { UnitRef } from '../types.ts'

export interface CgroupInfo {
  /** The service the process runs in, when any (scopes and slices are not services). */
  unit: UnitRef | null
  /** Docker / Podman container id, for a process running inside a container. */
  containerId: string | null
  /** The innermost `.scope` (`app-gnome-code-1234.scope`), when there is no unit. */
  scope: string | null
}

const CONTAINER = /^(?:docker|libpod|crio|cri-containerd)-([0-9a-f]{12,64})\.scope$/

/** The cgroup path: the unified (`0::`) line, else the `name=systemd` line, else the input. */
function pathOf(text: string): string {
  const lines = text.split('\n').filter(Boolean)
  if (lines.length === 1 && lines[0].startsWith('/')) return lines[0]
  let v1: string | null = null
  for (const line of lines) {
    const m = /^\d+:([^:]*):(.*)$/.exec(line)
    if (!m) continue
    if (m[1] === '' && m[2] !== '/') return m[2]
    if (m[1] === 'name=systemd') v1 = m[2]
  }
  return v1 ?? lines.find((l) => l.startsWith('/')) ?? ''
}

/**
 * A cgroup path (from `ss -e` or `/proc/<pid>/cgroup`) → systemd unit, container, scope.
 * Units under `user@<uid>.service` are user units; `user@<uid>.service` itself is not a unit
 * to stop (it is the whole user session).
 */
export function parseCgroup(text: string): CgroupInfo {
  const path = pathOf(text.trim())
  const segments = path.split('/').filter(Boolean)
  let containerId: string | null = null
  let unit: UnitRef | null = null
  let scope: string | null = null
  const user = segments.some((s) => /^user@\d+\.service$/.test(s))
  for (const s of segments) {
    const c = CONTAINER.exec(s)
    if (c) containerId = c[1]
  }
  for (let i = segments.length - 1; i >= 0; i--) {
    const s = segments[i]
    if (/^user@\d+\.service$/.test(s)) break
    if (s.endsWith('.service')) {
      unit = { name: s, user }
      break
    }
    if (s.endsWith('.scope') && scope === null && !CONTAINER.test(s)) scope = s
  }
  return { unit, containerId, scope: unit ? null : scope }
}
