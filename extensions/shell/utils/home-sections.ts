import type { ListItem, Tool } from '../types.ts'
import type { OmnibarSection } from './list-results.ts'

export interface HomeOptions {
  /** Pinned tool ids in the user's order. */
  pinned: string[]
  /** Tool ids hidden from home (still found when typing). */
  hidden: string[]
  /** "Show hidden tools" shell setting. */
  showHidden: boolean
}

/** Number of recent tools on home (pinned tools are skipped). */
export const RECENT_LIMIT = 5

/** Base list row for a tool (shared by home and the typed flat list). */
export function toolListItem(t: Tool): ListItem {
  return {
    id: t.id,
    title: t.manifest.name,
    subtitle: (t.manifest as { id?: string }).id || 'Tool',
    icon: t.manifest.icon,
    isTool: true,
    kind: 'tool',
    value: t.manifest.name,
  }
}

/**
 * Empty-query home page: ★ Pinned (user order), Recent
 * (top 5, minus pinned), then every other tool as one flat alphabetical list.
 * Hidden tools are dropped unless `showHidden`.
 */
export function buildHomeSections(
  tools: Tool[],
  recentToolIds: string[],
  opts: HomeOptions
): OmnibarSection[] {
  const hiddenSet = new Set(opts.hidden)
  const byId = new Map<string, Tool>()
  for (const tool of tools) if (!byId.has(tool.id)) byId.set(tool.id, tool)

  const visible = (id: string) => opts.showHidden || !hiddenSet.has(id)
  const row = (tool: Tool, extra: Partial<ListItem>): ListItem => ({
    ...toolListItem(tool),
    ...(hiddenSet.has(tool.id) ? { hiddenFromHome: true } : {}),
    ...extra,
  })

  const sections: OmnibarSection[] = []

  const pinnedIds = [...new Set(opts.pinned)].filter((id) => byId.has(id) && visible(id))
  if (pinnedIds.length > 0) {
    sections.push({
      id: 'pinned',
      label: '★ Pinned',
      labelKey: 'sections.pinned',
      home: true,
      items: pinnedIds.map((id) => row(byId.get(id)!, { homeSection: 'pinned' })),
    })
  }

  const pinnedSet = new Set(pinnedIds)
  const recentIds = [...new Set(recentToolIds)]
    .filter((id) => byId.has(id) && !pinnedSet.has(id) && visible(id))
    .slice(0, RECENT_LIMIT)
  if (recentIds.length > 0) {
    sections.push({
      id: 'recent',
      label: 'Recent',
      labelKey: 'sections.recent',
      home: true,
      items: recentIds.map((id) => row(byId.get(id)!, { homeSection: 'recent' })),
    })
  }

  const recentSet = new Set(recentIds)
  const rest = [...byId.values()]
    .filter((tool) => visible(tool.id) && !pinnedSet.has(tool.id) && !recentSet.has(tool.id))
    .sort((a, b) =>
      a.manifest.name.localeCompare(b.manifest.name, undefined, { sensitivity: 'base' })
    )
  if (rest.length > 0) {
    sections.push({
      id: 'all',
      // No header: the remaining tools need no title on home.
      label: '',
      home: true,
      items: rest.map((tool) => row(tool, { homeSection: 'all' })),
    })
  }

  return sections
}
