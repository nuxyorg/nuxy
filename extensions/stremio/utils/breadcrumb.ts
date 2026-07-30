import type { ContentType } from '../types.ts'

export interface BreadcrumbSegment {
  label: string
  depth: number
}

export interface BreadcrumbContext {
  view: 'meta' | 'episodes' | 'streams'
  metaQuery: string
  selectedMetaName: string | null
  selectedMetaType: ContentType | null
  selectedEpisodeLabel: string | null
  onHomeScreen: boolean
}

/** Build breadcrumb segments for the current drill-in path. */
export function buildBreadcrumbSegments(ctx: BreadcrumbContext): BreadcrumbSegment[] {
  if (ctx.onHomeScreen) return []

  const segments: BreadcrumbSegment[] = []

  if (ctx.metaQuery.trim()) {
    segments.push({ label: ctx.metaQuery.trim(), depth: 0 })
  } else {
    segments.push({ label: 'Home', depth: 0 })
  }

  if (ctx.selectedMetaName && ctx.view !== 'meta') {
    segments.push({ label: ctx.selectedMetaName, depth: 1 })
  }

  if (ctx.view === 'streams' && ctx.selectedMetaType === 'series' && ctx.selectedEpisodeLabel) {
    segments.push({ label: ctx.selectedEpisodeLabel, depth: 2 })
  }

  return segments
}
