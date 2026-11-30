import type { QueryAttachment } from '@nuxyorg/core'
import type { Tool, ListItem, ProviderState, Provider, UsageStats } from '../types.ts'
import { buildHomeSections, toolListItem, type HomeOptions } from './home-sections.ts'
import { searchKey } from './search-key.ts'
import { ATTACH_PATH_ITEM_ID, acceptsAttachments, imagePathFromQuery } from './attachments.ts'

/** Omnibar attachment state for `buildOmnibarSections`. */
export interface AttachmentOptions {
  attachments: QueryAttachment[]
  /** Title of the "Use as attachment" row (translated by the caller). */
  useAsAttachmentLabel?: string
}

export interface OmnibarSection {
  id: string
  label: string
  /** i18n key (in the shell's own locale namespace) to resolve `label` at render time. */
  labelKey?: string
  items: ListItem[]
  loading?: boolean
  /** Home-page section (pinned, recent, all tools): rendered in the tools zone. */
  home?: boolean
}

export interface OmnibarSectionsResult {
  sections: OmnibarSection[]
  flatItems: ListItem[]
}

const DEFAULT_GROUP_LABELS: Record<string, string> = {
  actions: 'Tool actions',
}

function affinityScore(toolId: string, query: string, usageStats: UsageStats): number {
  const entry = usageStats[toolId]
  if (!entry?.queries?.length) return 0
  return entry.queries.filter((q) => q.startsWith(query) || query.startsWith(q)).length
}

/** Small ranking nudges for typed results: pinned beats recent, both lose to real affinity. */
const PINNED_BOOST = 1
const RECENT_BOOST = 0.5

function filterTools(
  tools: Tool[],
  savedQuery: string,
  recentToolIds: string[],
  usageStats: UsageStats = {},
  home?: HomeOptions
): ListItem[] {
  const attention = home?.attention ?? {}
  const toolItems: ListItem[] = tools.map((t) => toolListItem(t, attention[t.id] === true))

  if (savedQuery.trim().length > 0) {
    const needle = searchKey(savedQuery)
    const filtered = toolItems.filter(
      (item) => searchKey(item.title).includes(needle) || searchKey(item.id).includes(needle)
    )
    const lq = savedQuery.trim().toLowerCase()
    if (home) {
      const pinnedSet = new Set(home.pinned)
      const recentSet = new Set(recentToolIds)
      const score = (id: string) =>
        affinityScore(id, lq, usageStats) +
        (pinnedSet.has(id) ? PINNED_BOOST : 0) +
        (recentSet.has(id) ? RECENT_BOOST : 0)
      filtered.sort((a, b) => score(b.id) - score(a.id))
    } else if (Object.keys(usageStats).length > 0) {
      filtered.sort(
        (a, b) => affinityScore(b.id, lq, usageStats) - affinityScore(a.id, lq, usageStats)
      )
    }
    return filtered
  }

  if (recentToolIds.length > 0) {
    const recentSet = new Set(recentToolIds)
    const recent = [...new Set(recentToolIds)]
      .map((id) => toolItems.find((t) => t.id === id))
      .filter((x): x is ListItem => Boolean(x))
    const rest = toolItems.filter((t) => !recentSet.has(t.id))
    return [...recent, ...rest]
  }

  return toolItems
}

/** A provider row that only opens the provider's own tool: the same thing as its Tools row. */
function opensOwnTool(item: ListItem): boolean {
  return item.execute?.channel === 'open' && item.id === item.providerId
}

function itemDedupeKey(item: ListItem): string {
  if (opensOwnTool(item)) return item.id
  if (item.execute) {
    const payload = item.execute.payload === undefined ? '' : JSON.stringify(item.execute.payload)
    return `execute:${item.providerId ?? item.id}:${item.id}:${item.execute.channel}:${payload}`
  }
  return item.id
}

/** Whether a provider item renders as a card (top zone) given its provider's type. */
function isCardItem(item: ListItem, type: ProviderState['type']): boolean {
  if (item.display === 'card') return true
  if (item.display === 'row') return false
  return type === 'result' || type === 'compare'
}

/** Stamps the producing provider's id so execute / Shift+Enter can route to it. */
function withProviderId(item: ListItem, providerId: string): ListItem {
  return item.providerId ? item : { ...item, providerId }
}

function dedupeItems(items: ListItem[], seenKeys: Set<string>): ListItem[] {
  const out: ListItem[] = []
  for (const item of items) {
    const key = itemDedupeKey(item)
    if (seenKeys.has(key)) continue
    seenKeys.add(key)
    out.push(item)
  }
  return out
}

const NEUTRAL_CONFIDENCE = 0.5

function confidenceOf(item: ListItem): number {
  const c = item.confidence
  if (typeof c !== 'number' || Number.isNaN(c)) return NEUTRAL_CONFIDENCE
  return Math.min(1, Math.max(0, c))
}

/** Stable in-place sort, highest confidence first; ties keep provider order. */
function sortByConfidence(items: ListItem[]): void {
  items.sort((a, b) => confidenceOf(b) - confidenceOf(a))
}

function bestConfidence(section: OmnibarSection): number {
  if (section.items.length === 0) return NEUTRAL_CONFIDENCE
  return Math.max(...section.items.map(confidenceOf))
}

/**
 * Provider sections by their best item's confidence (stable; ties keep provider order),
 * so catch-all fallbacks ("Ask Ollama", "Save as note") sink below specific matches.
 * Tools / attachment sections keep their place in front.
 */
function sortProviderSections(
  sections: OmnibarSection[],
  sectionByKey: Map<string, OmnibarSection>
): void {
  const providerSections = new Set(sectionByKey.values())
  const start = sections.findIndex((s) => providerSections.has(s))
  if (start < 0) return
  const sorted = sections.slice(start).sort((a, b) => bestConfidence(b) - bestConfidence(a))
  sections.splice(start, sorted.length, ...sorted)
}

export function buildOmnibarSections(
  tools: Tool[],
  savedQuery: string,
  providerStates: Record<string, ProviderState>,
  recentToolIds: string[],
  providers: Provider[] = [],
  usageStats: UsageStats = {},
  home?: HomeOptions,
  attachmentOptions?: AttachmentOptions
): OmnibarSectionsResult {
  const sections: OmnibarSection[] = []
  const seenKeys = new Set<string>()
  const attachments = attachmentOptions?.attachments ?? []
  const attachMode = attachments.length > 0

  if (attachMode) {
    // An attachment narrows the omnibar to the providers that accept it: no tools, no home.
  } else if (home && savedQuery.trim().length === 0) {
    // Home: pinned/recent plus category rows (or a drilled-in category). No dedupe.
    sections.push(...buildHomeSections(tools, recentToolIds, home))
  } else {
    const filteredTools = dedupeItems(
      filterTools(tools, savedQuery, recentToolIds, usageStats, home),
      seenKeys
    )
    if (filteredTools.length > 0) {
      sections.push({
        id: 'tools',
        label: 'Tools',
        labelKey: 'sections.tools',
        items: filteredTools,
      })
    }
  }

  if (!attachMode && attachmentOptions) {
    const imagePath = imagePathFromQuery(savedQuery)
    if (imagePath) {
      sections.unshift({
        id: 'attach',
        label: 'Attachment',
        labelKey: 'sections.attachment',
        items: [
          {
            id: ATTACH_PATH_ITEM_ID,
            kind: 'attach',
            title: attachmentOptions.useAsAttachmentLabel ?? 'Use as attachment',
            subtitle: imagePath,
            icon: 'image',
            value: imagePath,
          },
        ],
      })
    }
  }

  const providerOrder =
    providers.length > 0 ? providers.map((p) => p.id) : Object.keys(providerStates)
  const sectionByKey = new Map<string, OmnibarSection>()

  for (const provId of providerOrder) {
    const state = providerStates[provId]
    if (!state) continue
    const rowItems = (state.items ?? [])
      .filter((item) => !isCardItem(item, state.type))
      .map((item) => withProviderId(item, provId))
    // Result/compare providers only contribute explicit `display: 'row'` items here.
    if (state.type !== 'list' && rowItems.length === 0) continue
    const rowsLoading = state.type === 'list' && state.loading

    const provider = providers.find((p) => p.id === provId)
    if (attachMode) {
      if (provider && !acceptsAttachments(provider, attachments)) continue
    } else if (savedQuery.trim().length === 0 && provider?.manifest?.providerGroup) continue

    const groupKey = provider?.manifest?.providerGroup
    const sectionKey = groupKey || provId
    const sectionLabel = groupKey
      ? (provider?.manifest?.providerGroupLabel ?? DEFAULT_GROUP_LABELS[groupKey] ?? groupKey)
      : state.name

    const hasItems = rowItems.length > 0
    if (!rowsLoading && !hasItems) continue

    const items = hasItems ? dedupeItems(rowItems, seenKeys) : []
    // Every row was a duplicate (e.g. its own tool already in Tools): no empty section.
    if (!rowsLoading && items.length === 0) continue

    let section = sectionByKey.get(sectionKey)
    if (!section) {
      section = {
        id: sectionKey,
        label: sectionLabel,
        labelKey: groupKey ? `sections.${groupKey}` : undefined,
        items: [],
        loading: false,
      }
      sectionByKey.set(sectionKey, section)
      sections.push(section)
    }

    if (rowsLoading) section.loading = true
    section.items.push(...items)
  }

  for (const section of sectionByKey.values()) sortByConfidence(section.items)
  sortProviderSections(sections, sectionByKey)

  const flatItems = sections.flatMap((s) => s.items)
  return { sections, flatItems }
}

export function buildListResults(
  tools: Tool[],
  savedQuery: string,
  providerStates: Record<string, ProviderState>,
  recentToolIds: string[],
  usageStats: UsageStats = {}
): ListItem[] {
  return buildOmnibarSections(tools, savedQuery, providerStates, recentToolIds, [], usageStats)
    .flatItems
}

/** One provider's cards in the top results zone. */
export interface ProviderCardGroup {
  id: string
  name: string
  /** Card style: compare cards for compare providers, result cards otherwise. */
  type: 'result' | 'compare'
  loading: boolean
  items: ListItem[]
}

/**
 * Card groups in UI order. Result/compare providers contribute their items
 * (minus `display: 'row'`), any provider contributes `display: 'card'` items.
 * A result/compare provider that is still loading with no items yields an
 * empty group (skeleton).
 */
export function buildProviderCardGroups(
  providerStates: Record<string, ProviderState>,
  providers: Provider[] = []
): ProviderCardGroup[] {
  const order = providers.length > 0 ? providers.map((p) => p.id) : Object.keys(providerStates)
  const groups: ProviderCardGroup[] = []

  for (const provId of order) {
    const state = providerStates[provId]
    if (!state) continue
    const cardProvider = state.type === 'result' || state.type === 'compare'
    const type: ProviderCardGroup['type'] = state.type === 'compare' ? 'compare' : 'result'
    const items: ListItem[] = []
    for (const item of state.items ?? []) {
      if (!isCardItem(item, state.type)) continue
      if (type === 'compare') {
        const meta = (item as ListItem & { meta?: { left?: unknown; right?: unknown } }).meta
        if (!meta?.left || !meta?.right) continue
      }
      items.push({
        ...withProviderId(item, provId),
        value: item.value != null ? String(item.value) : item.value,
        isProviderCard: true,
      })
    }
    const showSkeleton = cardProvider && state.loading && (state.items?.length ?? 0) === 0
    if (items.length === 0 && !showSkeleton) continue
    groups.push({
      id: provId,
      name: state.name,
      type,
      loading: cardProvider && state.loading,
      items,
    })
  }

  return groups
}

/** Result/compare provider cards in the top results zone (UI order). */
export function buildProviderCardItems(
  providerStates: Record<string, ProviderState>,
  providers: Provider[] = []
): ListItem[] {
  return buildProviderCardGroups(providerStates, providers).flatMap((g) => g.items)
}

/** Flat navigable list matching on-screen order: cards, then tools, then list providers. */
export function buildNavigableResults(
  listResults: ListItem[],
  providerStates: Record<string, ProviderState>,
  providers: Provider[] = []
): ListItem[] {
  return [...buildProviderCardItems(providerStates, providers), ...listResults]
}
