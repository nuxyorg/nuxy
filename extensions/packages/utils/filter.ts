import type {
  Facet,
  Facets,
  InstalledPackage,
  PackageGroup,
  PackageRow,
  UpdateInfo,
} from '../types.ts'
import { splitQueryGroups, type ParsedQuery, type SetFilter } from './query.ts'

/** Any comma group matches when all of its words do (see `splitQueryGroups`). */
function matchesText(haystack: string, text: string): boolean {
  const groups = splitQueryGroups(text.toLowerCase())
  if (groups.length === 0) return true
  const h = haystack.toLowerCase()
  return groups.some((words) => words.every((w) => h.includes(w)))
}

function inSet(p: InstalledPackage, set: SetFilter, updates: Map<string, UpdateInfo>): boolean {
  switch (set) {
    case 'installed':
      return true
    case 'explicit':
      return p.explicit
    case 'deps':
      return !p.explicit
    case 'aur':
      return p.foreign
    case 'orphans':
      return p.orphan
    case 'updates':
      return updates.has(p.name)
  }
}

const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** Installed packages filtered/sorted by the query. No set filter → explicitly installed. */
export function buildLocalRows(
  installed: InstalledPackage[],
  q: ParsedQuery,
  updates: Map<string, UpdateInfo>
): PackageRow[] {
  const sets: SetFilter[] = q.sets.length ? q.sets : ['explicit']
  const rows = installed.filter(
    (p) =>
      sets.every((s) => inSet(p, s, updates)) &&
      (!q.text || matchesText(`${p.name} ${p.description}`, q.text)) &&
      (!q.repo || eq(p.repo, q.repo)) &&
      (!q.group || p.groups.some((g) => eq(g, q.group!))) &&
      (!q.category || p.categories.some((c) => eq(c, q.category!)))
  )
  const sort = q.sort ?? 'installed'
  rows.sort((a, b) =>
    sort === 'name'
      ? a.name.localeCompare(b.name)
      : sort === 'size'
        ? b.installedSize - a.installedSize
        : b.installDate - a.installDate
  )
  return rows.map((p) => ({
    name: p.name,
    description: p.description,
    installed: true,
    sources: [{ repo: p.repo, version: p.version, installed: true }],
    local: p,
    update: updates.get(p.name),
  }))
}

/** Repository search results narrowed by `@repo` and ordered by `@sort:name`. */
export function filterRemoteRows(groups: PackageGroup[], q: ParsedQuery): PackageRow[] {
  let rows: PackageRow[] = groups
  if (q.repo) {
    rows = rows
      .map((g) => ({ ...g, sources: g.sources.filter((s) => eq(s.repo, q.repo!)) }))
      .filter((g) => g.sources.length > 0)
  }
  if (q.sort === 'name') rows = [...rows].sort((a, b) => a.name.localeCompare(b.name))
  return rows
}

function countFacet(values: string[]): Facet[] {
  const counts = new Map<string, number>()
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1)
  return [...counts]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value))
}

/** Repos, groups and categories present among installed packages (for the Ctrl+K menu). */
export function collectFacets(installed: InstalledPackage[]): Facets {
  return {
    repos: countFacet(installed.map((p) => p.repo).filter(Boolean)),
    groups: countFacet(installed.flatMap((p) => p.groups)),
    categories: countFacet(installed.flatMap((p) => p.categories)),
  }
}
