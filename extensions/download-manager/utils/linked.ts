/** Linked downloads (an output and the parts merged into it): list order and progress segments. */
import type { DownloadItem } from '../types.ts'

const byNewest = (a: DownloadItem, b: DownloadItem) => b.createdAt.localeCompare(a.createdAt)
const byOldest = (a: DownloadItem, b: DownloadItem) => a.createdAt.localeCompare(b.createdAt)

/**
 * Newest first; each group output is followed by its parts in the order they
 * started. Parts without a listed output keep their own place.
 */
export function orderLinked(items: DownloadItem[]): DownloadItem[] {
  const outputs = new Set(items.filter((i) => i.group?.role === 'output').map((i) => i.group!.id))
  const partsOf = new Map<string, DownloadItem[]>()
  const top: DownloadItem[] = []
  for (const item of items) {
    const g = item.group
    if (g?.role === 'part' && outputs.has(g.id)) {
      partsOf.set(g.id, [...(partsOf.get(g.id) ?? []), item])
    } else {
      top.push(item)
    }
  }
  return top
    .sort(byNewest)
    .flatMap((item) =>
      item.group?.role === 'output'
        ? [item, ...(partsOf.get(item.group.id) ?? []).sort(byOldest)]
        : [item]
    )
}

export interface ProgressSegment {
  value: number
  /** null = size unknown (indeterminate). */
  max: number | null
}

/** One progress segment per part of `groupId`, in download order; finished parts are full. */
export function groupSegments(items: DownloadItem[], groupId: string): ProgressSegment[] {
  return items
    .filter((i) => i.group?.id === groupId && i.group.role === 'part')
    .sort(byOldest)
    .map((p) =>
      p.status === 'completed'
        ? { value: 1, max: 1 }
        : { value: p.bytesDownloaded, max: p.totalBytes }
    )
}
