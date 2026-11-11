import type {
  InfoField,
  InfoFieldId,
  InstalledPackage,
  PackageGroup,
  PackageInfo,
  PackageSource,
  UpdateInfo,
} from '../types.ts'

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*m/g
const HEADER = /^([^\s/]+)\/(\S+)\s+(\S+)(.*)$/
const PACKAGE_NAME = /^[a-z0-9@._+][a-z0-9@._+-]*$/i

/** Parses `pacman -Ss` / `yay -Ss` / `paru -Ss` output (header line + indented description). */
export function parseSearchOutput(output: string): PackageInfo[] {
  const packages: PackageInfo[] = []
  for (const rawLine of output.replace(ANSI, '').split('\n')) {
    if (!rawLine.trim()) continue
    const isDescription = /^\s/.test(rawLine)
    const last = packages[packages.length - 1]
    if (isDescription) {
      if (last)
        last.description = last.description
          ? `${last.description} ${rawLine.trim()}`
          : rawLine.trim()
      continue
    }
    const m = HEADER.exec(rawLine.trim())
    if (!m) continue
    const [, repo, name, version, rest] = m
    packages.push({ repo, name, version, description: '', installed: /installed/i.test(rest) })
  }
  return packages
}

/** Exact name match first, then name-prefix matches; original order otherwise. */
export function rankPackages(packages: PackageInfo[], query: string): PackageInfo[] {
  const q = query.trim().toLowerCase().split(/\s+/)[0] ?? ''
  const score = (p: PackageInfo): number => {
    const n = p.name.toLowerCase()
    if (n === q) return 0
    if (n.startsWith(q)) return 1
    return 2
  }
  return packages
    .map((p, i) => ({ p, i, s: score(p) }))
    .sort((a, b) => a.s - b.s || a.i - b.i)
    .map((x) => x.p)
}

const REPO_NAME = /^[a-z0-9][a-z0-9._-]*$/i

export function isValidRepoName(repo: string): boolean {
  return REPO_NAME.test(repo)
}

export function isValidPackageName(name: string): boolean {
  return PACKAGE_NAME.test(name) && !name.startsWith('-')
}

/** Collapses entries with the same name (different repos) into one group, in first-seen order. */
export function groupPackages(packages: PackageInfo[]): PackageGroup[] {
  const byName = new Map<string, PackageGroup>()
  for (const p of packages) {
    let group = byName.get(p.name)
    if (!group) {
      group = { name: p.name, description: p.description, installed: false, sources: [] }
      byName.set(p.name, group)
    }
    group.sources.push({ repo: p.repo, version: p.version, installed: p.installed })
    group.installed ||= p.installed
    if (!group.description) group.description = p.description
  }
  return [...byName.values()]
}

/** The source to show details for / preselect: the installed one, else the first. */
export function preferredSource(sources: PackageSource[]): PackageSource | null {
  return sources.find((s) => s.installed) ?? sources[0] ?? null
}

/** `-Si` keys (C locale) → field id, in display order. */
const INFO_KEYS: Array<[string, InfoFieldId]> = [
  ['Version', 'version'],
  ['Install Reason', 'installReason'],
  ['Install Date', 'installDate'],
  ['Groups', 'groups'],
  ['Required By', 'requiredBy'],
  ['URL', 'url'],
  ['Licenses', 'licenses'],
  ['Depends On', 'depends'],
  ['Optional Deps', 'optionalDeps'],
  ['Download Size', 'downloadSize'],
  ['Installed Size', 'installedSize'],
  ['Packager', 'packager'],
  ['Maintainer', 'maintainer'],
  ['Votes', 'votes'],
  ['Popularity', 'popularity'],
  ['Build Date', 'buildDate'],
  ['Last Modified', 'lastModified'],
  ['AUR URL', 'aurUrl'],
  ['Out-of-date', 'outOfDate'],
]

/** Space-separated package lists read better comma-separated. */
const LIST_FIELDS = new Set<InfoFieldId>(['depends', 'groups', 'requiredBy'])

/** Raw `Key : value` map of one `-Si`/`-Qi` record (continuation lines kept). */
function parseRecord(output: string): Map<string, string[]> {
  const raw = new Map<string, string[]>()
  let current: string[] | null = null
  for (const line of output.replace(ANSI, '').split('\n')) {
    if (!line.trim()) continue
    const m = /^(\S[^:]*?)\s*:\s?(.*)$/.exec(line)
    if (m && !/^\s/.test(line)) {
      current = [m[2].trim()]
      if (!raw.has(m[1].trim())) raw.set(m[1].trim(), current)
    } else if (current) {
      current.push(line.trim())
    }
  }
  return raw
}

function recordValue(raw: Map<string, string[]>, key: string): string {
  const value = (raw.get(key) ?? []).filter(Boolean).join('\n')
  return value === 'None' ? '' : value
}

function listValue(raw: Map<string, string[]>, key: string): string[] {
  return recordValue(raw, key).split(/\s+/).filter(Boolean)
}

function recordFields(raw: Map<string, string[]>): InfoField[] {
  const fields: InfoField[] = []
  for (const [key, id] of INFO_KEYS) {
    let value = recordValue(raw, key)
    if (!value) continue
    if (LIST_FIELDS.has(id)) {
      // Drop soname provides (libfoo.so=1-64) — noise next to real package names.
      value = value
        .split(/\s+/)
        .filter((dep) => !/\.so(=|$)/.test(dep))
        .join(', ')
      if (!value) continue
    }
    fields.push({ id, value })
  }
  return fields
}

/** Parses `pacman -Si` / `yay -Si` output (`Key : value`, indented continuation lines). */
export function parseInfoOutput(output: string): InfoField[] {
  return recordFields(parseRecord(output))
}

const SIZE_UNITS: Record<string, number> = { B: 1, KiB: 1024, MiB: 1024 ** 2, GiB: 1024 ** 3 }

/** "7.50 MiB" → bytes (0 when unparseable). */
export function parseSize(text: string): number {
  const m = /^([\d.]+)\s*(B|KiB|MiB|GiB)$/.exec(text.trim())
  return m ? parseFloat(m[1]) * SIZE_UNITS[m[2]] : 0
}

/**
 * Parses `pacman -Qi` for all installed packages (records separated by blank lines).
 * `repo`, `foreign`, `orphan` and `categories` are filled in later by the backend.
 */
export function parseInstalledOutput(output: string): InstalledPackage[] {
  return output
    .replace(ANSI, '')
    .split(/\n\s*\n/)
    .map(parseRecord)
    .filter((raw) => raw.has('Name'))
    .map((raw) => ({
      name: recordValue(raw, 'Name'),
      version: recordValue(raw, 'Version'),
      description: recordValue(raw, 'Description'),
      repo: '',
      foreign: false,
      explicit: /explicit/i.test(recordValue(raw, 'Install Reason')),
      orphan: false,
      installDate: Date.parse(recordValue(raw, 'Install Date')) || 0,
      installedSize: parseSize(recordValue(raw, 'Installed Size')),
      groups: listValue(raw, 'Groups'),
      categories: [],
      requiredBy: listValue(raw, 'Required By'),
      fields: recordFields(raw),
    }))
}

/** From `pacman -Sl`: name → repo whose version is the installed one (`[installed]`). */
export function parseSyncInstalledRepos(output: string): Map<string, string> {
  const repos = new Map<string, string>()
  for (const line of output.split('\n')) {
    const m = /^(\S+) (\S+) \S+ \[installed\]$/.exec(line.trim())
    if (m && !repos.has(m[2])) repos.set(m[2], m[1])
  }
  return repos
}

/** From `pacman -Qo files…`: file → owning package. */
export function parseOwners(output: string): Map<string, string> {
  const owners = new Map<string, string>()
  for (const line of output.split('\n')) {
    const m = /^(\S.*) is owned by (\S+) \S+$/.exec(line.trim())
    if (m) owners.set(m[1], m[2])
  }
  return owners
}

/** From `grep -H ^Categories= *.desktop`: file → categories. */
export function parseDesktopCategories(output: string): Map<string, string[]> {
  const categories = new Map<string, string[]>()
  for (const line of output.split('\n')) {
    const m = /^(.+?\.desktop):Categories=(.*)$/.exec(line.trim())
    if (!m) continue
    const list = m[2]
      .split(';')
      .map((c) => c.trim())
      .filter(Boolean)
    if (list.length) categories.set(m[1], list)
  }
  return categories
}

/** `checkupdates` / `yay -Qua` output (`name old -> new`). */
export function parseUpdates(output: string): Map<string, UpdateInfo> {
  const updates = new Map<string, UpdateInfo>()
  for (const line of output.replace(ANSI, '').split('\n')) {
    const m = /^(\S+)\s+(\S+)\s+->\s+(\S+)/.exec(line.trim())
    if (m) updates.set(m[1], { current: m[2], latest: m[3] })
  }
  return updates
}

/** Parses `pacman -Q` output (`name version` per line). */
export function parseQueryOutput(output: string): Map<string, string> {
  const versions = new Map<string, string>()
  for (const line of output.replace(ANSI, '').split('\n')) {
    const [name, version] = line.trim().split(/\s+/)
    if (name && version) versions.set(name, version)
  }
  return versions
}

/**
 * `-Ss` marks every repo offering an installed package name as installed. Using the
 * locally installed version, keep the mark only on the source that actually matches.
 * Groups where no source matches (e.g. an older build is installed) are left unchanged.
 */
export function applyInstalledVersions(
  groups: PackageGroup[],
  installedVersions: Map<string, string>
): PackageGroup[] {
  return groups.map((group) => {
    const version = installedVersions.get(group.name)
    if (!version || !group.sources.some((s) => s.version === version)) return group
    return {
      ...group,
      sources: group.sources.map((s) => ({ ...s, installed: s.version === version })),
    }
  })
}
