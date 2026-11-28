import type { HaEntity, HaEvalItem } from '../types.ts'

export const EXT_ID = 'com.nuxy.home-assistant'

const MAX_RESULTS = 5
const MIN_QUERY_LENGTH = 2

/** Domains Enter toggles straight from the omnibar; others open the tool. */
const OMNIBAR_TOGGLE_DOMAINS = new Set(['light', 'switch', 'fan', 'input_boolean', 'lock'])

const DOMAIN_ICONS: Record<string, string> = {
  light: 'sun',
  switch: 'power',
  fan: 'power',
  input_boolean: 'power',
  climate: 'cloud-sun',
}

export interface EntityMatch {
  entity: HaEntity
  confidence: number
}

type Translate = (key: string, params?: Record<string, string | number>) => string

/**
 * Matches entities whose name, entity id or domain contain every word of `text`
 * (any order, case-insensitive). Exact name matches rank first.
 */
export function matchEntities(entities: HaEntity[], text: string): EntityMatch[] {
  const q = text.trim().toLowerCase()
  if (q.length < MIN_QUERY_LENGTH) return []
  const words = q.split(/\s+/)

  const matches: EntityMatch[] = []
  for (const entity of entities) {
    const name = entity.name.toLowerCase()
    const haystack = `${name} ${entity.entityId.toLowerCase()} ${entity.domain.toLowerCase()}`
    if (!words.every((w) => haystack.includes(w))) continue
    const confidence = name === q ? 0.9 : name.startsWith(q) ? 0.75 : 0.6
    matches.push({ entity, confidence })
  }

  return matches
    .sort((a, b) => b.confidence - a.confidence || a.entity.name.localeCompare(b.entity.name))
    .slice(0, MAX_RESULTS)
}

function entityIcon(entity: HaEntity): string {
  if (entity.domain === 'lock') return entity.state === 'locked' ? 'lock' : 'unlock'
  return DOMAIN_ICONS[entity.domain] ?? 'zap'
}

function stateLabel(entity: HaEntity, t: Translate): string {
  if (entity.state === 'on') return t('climate.on')
  if (entity.state === 'off') return t('climate.off')
  return entity.unit ? `${entity.state} ${entity.unit}` : entity.state
}

export function buildEvalItem(entity: HaEntity, confidence: number, t: Translate): HaEvalItem {
  const toggles = OMNIBAR_TOGGLE_DOMAINS.has(entity.domain)
  return {
    id: EXT_ID,
    title: entity.name,
    subtitle: t(toggles ? 'provider.toggleSubtitle' : 'provider.openSubtitle', {
      state: stateLabel(entity, t),
    }),
    icon: entityIcon(entity),
    execute: toggles
      ? { channel: 'ha:toggle', payload: { entityId: entity.entityId } }
      : { channel: 'ha:open', payload: { query: entity.name } },
    toolQuery: entity.name,
    confidence,
  }
}
