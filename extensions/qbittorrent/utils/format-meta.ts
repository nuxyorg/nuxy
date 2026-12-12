import type { TorrentItem } from '../types.ts'
import { formatSpeed } from './format.ts'

/** `↓≤500 KB/s ↑≤100 KB/s` for the limits that are set, or `''`. */
export function formatLimits(item: Pick<TorrentItem, 'dlLimit' | 'upLimit'>): string {
  const parts: string[] = []
  if (item.dlLimit > 0) parts.push(`↓≤${formatSpeed(item.dlLimit)}`)
  if (item.upLimit > 0) parts.push(`↑≤${formatSpeed(item.upLimit)}`)
  return parts.join(' ')
}

/** Appends set speed limits and non-empty category/tags to a torrent's status meta line, separated by " · ". */
export function formatItemMeta(item: TorrentItem, statusLine: string): string {
  const parts = [statusLine]
  const limits = formatLimits(item)
  if (limits) parts.push(limits)
  if (item.category.trim()) parts.push(item.category.trim())
  const tags = item.tags
    .split(',')
    .map((tag) => tag.trim())
    .filter(Boolean)
  if (tags.length > 0) parts.push(tags.join(', '))
  return parts.join(' · ')
}
