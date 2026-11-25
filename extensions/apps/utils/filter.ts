import type { AppsSection, StoredApps, DesktopApp, ListedApp } from '../types.ts'

export const SECTION_FAVORITES = 'favorites'
export const SECTION_ALL = 'all'

export function collectCategories(apps: DesktopApp[]): string[] {
  const set = new Set<string>()
  for (const app of apps) {
    for (const c of app.categories) set.add(c)
  }
  return [...set].sort((a, b) => a.localeCompare(b))
}

/** Sidebar rows: Favourites, All, then each XDG category. */
export function sidebarSections(categories: string[]): AppsSection[] {
  return [SECTION_FAVORITES, SECTION_ALL, ...categories]
}

export function normalizeSection(section: unknown): AppsSection {
  if (typeof section !== 'string' || !section.trim()) return SECTION_ALL
  return section.trim()
}

export function filterAndSortApps(
  apps: DesktopApp[],
  stored: StoredApps,
  opts: { query: string; section: AppsSection }
): ListedApp[] {
  const q = opts.query.trim().toLowerCase()
  const fav = new Set(stored.favorites)
  const recentAt = new Map(stored.recents.map((r) => [r.id, r.at]))
  const section = normalizeSection(opts.section)

  let listed: ListedApp[] = apps.map((app) => ({
    ...app,
    favorite: fav.has(app.id),
    recentAt: recentAt.get(app.id) ?? null,
  }))

  if (section === SECTION_FAVORITES) {
    listed = listed.filter((a) => a.favorite)
  } else if (section !== SECTION_ALL) {
    listed = listed.filter((a) => a.categories.includes(section))
  }

  if (q) {
    listed = listed.filter((a) => {
      const hay = `${a.name} ${a.id} ${a.genericName ?? ''}`.toLowerCase()
      return hay.includes(q)
    })
  }

  listed.sort((a, b) => {
    if (section !== SECTION_FAVORITES && a.favorite !== b.favorite) {
      return a.favorite ? -1 : 1
    }
    const ar = a.recentAt ?? 0
    const br = b.recentAt ?? 0
    if (ar !== br) return br - ar
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
  })
  return listed
}
