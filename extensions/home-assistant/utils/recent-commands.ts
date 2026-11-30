import type { HaEvalItem } from '../types.ts'
import { EXT_ID } from './omnibar.ts'

export const MAX_RECENT_COMMANDS = 5

export interface RecentCommand {
  title: string
  subtitle?: string
  icon?: string
  entityId: string
  domain: string
  service: string
  data?: Record<string, unknown>
  toolQuery?: string
}

type Translate = (key: string, params?: Record<string, string | number>) => string

/** Newest first; duplicates of the same entity+service are collapsed. */
export function pushRecentCommand(list: RecentCommand[], next: RecentCommand): RecentCommand[] {
  const key = `${next.entityId}|${next.service}|${JSON.stringify(next.data ?? {})}`
  const filtered = list.filter(
    (c) => `${c.entityId}|${c.service}|${JSON.stringify(c.data ?? {})}` !== key
  )
  return [next, ...filtered].slice(0, MAX_RECENT_COMMANDS)
}

export function recentCommandsToEvalItems(list: RecentCommand[], t: Translate): HaEvalItem[] {
  return list.map((c, i) => ({
    id: EXT_ID,
    title: c.title,
    subtitle: c.subtitle ?? t('omnibar.recent'),
    icon: c.icon ?? 'zap',
    execute: {
      channel: 'ha:command' as const,
      payload: {
        entityId: c.entityId,
        domain: c.domain,
        service: c.service,
        ...(c.data ? { data: c.data } : {}),
      },
    },
    toolQuery: c.toolQuery ?? c.title,
    confidence: 1 - i * 0.01,
  }))
}

/** `ha` / Home Assistant keyword → show recent commands (Spec 08). */
export function isHaRecentQuery(query: string): boolean {
  const f = query.trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  return f === 'ha' || f === 'home assistant' || f === 'homeassistant' || f === 'nuxy ha'
}
