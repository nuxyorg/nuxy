import { EXTENSION_CATEGORIES } from '@nuxyorg/core'
import type { ExtensionCategory } from '@nuxyorg/core'
import type { ListItem, Tool } from '../types.ts'
import type { OmnibarSection } from './list-results.ts'

export type HomeTranslate = (
  key: string,
  vars?: Record<string, string | number>,
  count?: number
) => string

export interface HomeOptions {
  /** Pinned tool ids in the user's order. */
  pinned: string[]
  /** Tool ids hidden from home (still found when typing). */
  hidden: string[]
  /** "Show hidden tools" shell setting. */
  showHidden: boolean
  /** Drilled-in category on the home page (`null` = root with category rows). */
  activeCategory: ExtensionCategory | null
  /** Shell translator; English fallbacks are used without it. */
  t?: HomeTranslate
  /** Ext ids with an active attention signal (tool-list `!` dot). */
  attention?: Record<string, boolean>
}

/** Number of recent tools on home (pinned tools are skipped). */
export const RECENT_LIMIT = 5
/** Tool names listed in a category row's subtitle before "+N". */
const SUBTITLE_NAMES = 3

export const CATEGORY_ICONS: Record<ExtensionCategory, string> = {
  system: 'settings',
  productivity: 'briefcase',
  media: 'video',
  ai: 'ai',
  developer: 'code',
  search: 'search',
  utilities: 'grid',
}

/** English copy of locales/en.json `categories.*`, used only when no translator is passed (tests, early boot). */
const CATEGORY_FALLBACK_LABELS: Record<ExtensionCategory, string> = {
  system: 'System',
  productivity: 'Productivity',
  media: 'Media',
  ai: 'AI',
  developer: 'Developer',
  search: 'Search',
  utilities: 'Utilities',
}

/** Manifest `category`, or `utilities` when missing/unknown. */
export function toolCategory(tool: Tool): ExtensionCategory {
  const c = (tool.manifest as { category?: unknown }).category
  return EXTENSION_CATEGORIES.includes(c as ExtensionCategory)
    ? (c as ExtensionCategory)
    : 'utilities'
}

/** Base list row for a tool (shared by home and the typed flat list). */
export function toolListItem(t: Tool, attention?: boolean): ListItem {
  return {
    id: t.id,
    title: t.manifest.name,
    subtitle: (t.manifest as { id?: string }).id || 'Tool',
    icon: t.manifest.icon,
    isTool: true,
    kind: 'tool',
    value: t.manifest.name,
    ...(attention ? { attention: true } : {}),
  }
}

function translateOr(
  t: HomeTranslate | undefined,
  key: string,
  fallback: string,
  vars?: Record<string, string | number>,
  count?: number
): string {
  if (!t) return fallback
  try {
    const out = t(key, vars, count)
    return out && out !== key ? out : fallback
  } catch {
    return fallback
  }
}

function groupVisibleByCategory(
  tools: Iterable<Tool>,
  visible: (id: string) => boolean
): Map<ExtensionCategory, Tool[]> {
  const grouped = new Map<ExtensionCategory, Tool[]>()
  for (const tool of tools) {
    if (!visible(tool.id)) continue
    const cat = toolCategory(tool)
    const list = grouped.get(cat) ?? []
    list.push(tool)
    grouped.set(cat, list)
  }
  for (const list of grouped.values()) {
    list.sort((a, b) =>
      a.manifest.name.localeCompare(b.manifest.name, undefined, { sensitivity: 'base' })
    )
  }
  return grouped
}

/**
 * Empty-query home page: ★ Pinned (user order), Recent (top 5, minus pinned),
 * then either category drill-in rows or the tools inside `activeCategory`.
 * Hidden tools are dropped unless `showHidden`.
 */
export function buildHomeSections(
  tools: Tool[],
  recentToolIds: string[],
  opts: HomeOptions
): OmnibarSection[] {
  const { t } = opts
  const hiddenSet = new Set(opts.hidden)
  const byId = new Map<string, Tool>()
  for (const tool of tools) if (!byId.has(tool.id)) byId.set(tool.id, tool)

  const visible = (id: string) => opts.showHidden || !hiddenSet.has(id)
  const attention = opts.attention ?? {}
  const row = (tool: Tool, extra: Partial<ListItem>): ListItem => ({
    ...toolListItem(tool, attention[tool.id] === true),
    ...(hiddenSet.has(tool.id) ? { hiddenFromHome: true } : {}),
    ...extra,
  })

  if (opts.activeCategory) {
    const cat = opts.activeCategory
    const list = groupVisibleByCategory(byId.values(), visible).get(cat) ?? []
    if (list.length === 0) return []
    return [
      {
        id: `category:${cat}`,
        label: translateOr(t, `categories.${cat}`, CATEGORY_FALLBACK_LABELS[cat]),
        labelKey: `categories.${cat}`,
        home: true,
        items: list.map((tool) => row(tool, { homeSection: 'category', category: cat })),
      },
    ]
  }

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

  const grouped = groupVisibleByCategory(byId.values(), visible)
  const categoryItems: ListItem[] = []
  for (const cat of EXTENSION_CATEGORIES) {
    const list = grouped.get(cat)
    if (!list?.length) continue
    const names = list.slice(0, SUBTITLE_NAMES).map((tl) => tl.manifest.name)
    const rest = list.length - names.length
    const more =
      rest > 0 ? ` ${translateOr(t, 'home.more', `+${rest}`, { count: rest }, rest)}` : ''
    categoryItems.push({
      id: `category:${cat}`,
      kind: 'category',
      category: cat,
      homeSection: 'categories',
      title: translateOr(t, `categories.${cat}`, CATEGORY_FALLBACK_LABELS[cat]),
      subtitle: `${names.join(', ')}${more}`,
      icon: CATEGORY_ICONS[cat],
      count: list.length,
    })
  }
  if (categoryItems.length > 0) {
    sections.push({
      id: 'categories',
      // No header: category rows are self-describing.
      label: '',
      home: true,
      items: categoryItems,
    })
  }

  return sections
}
