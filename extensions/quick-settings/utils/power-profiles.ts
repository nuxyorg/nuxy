import type { PowerProfile } from '../types.ts'
import type { Command } from './command.ts'

/** Display order: least to most power. Unknown profiles go last. */
export const PROFILE_ORDER = ['power-saver', 'balanced', 'performance']

const PROFILE_RE = /^(\*)?\s*([a-z][a-z0-9-]*):\s*$/
const DEGRADED_RE = /^\s+Degraded:\s*(.+?)\s*$/

/** Parses `powerprofilesctl list`; the active profile is marked with `*`. */
export function parsePowerProfiles(output: string): PowerProfile[] {
  const profiles: PowerProfile[] = []
  for (const line of output.split('\n')) {
    const m = PROFILE_RE.exec(line)
    if (m && !line.startsWith('    ')) {
      profiles.push({ name: m[2], active: Boolean(m[1]), degraded: null })
      continue
    }
    const d = DEGRADED_RE.exec(line)
    const current = profiles[profiles.length - 1]
    if (d && current && d[1] !== 'no') {
      current.degraded = /^yes \((.+)\)$/.exec(d[1])?.[1] ?? d[1]
    }
  }
  const rank = (name: string): number => {
    const i = PROFILE_ORDER.indexOf(name)
    return i < 0 ? PROFILE_ORDER.length : i
  }
  return profiles.sort((a, b) => rank(a.name) - rank(b.name))
}

export function isValidProfileName(name: unknown): name is string {
  return typeof name === 'string' && /^[a-z][a-z0-9-]*$/.test(name)
}

export function powerProfileSet(name: string): Command {
  if (!isValidProfileName(name)) throw new Error(`Invalid power profile: ${String(name)}`)
  return { cmd: 'powerprofilesctl', args: ['set', name] }
}
