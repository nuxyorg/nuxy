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

export function buildSceneItem(entity: HaEntity, confidence: number, t: Translate): HaEvalItem {
  return {
    id: EXT_ID,
    title: t('omnibar.runScene', { name: entity.name }),
    subtitle: stateLabel(entity, t),
    icon: entity.domain === 'script' ? 'play' : 'zap',
    execute: {
      channel: 'ha:command',
      payload: {
        entityId: entity.entityId,
        domain: entity.domain,
        service: 'turn_on',
      },
    },
    toolQuery: entity.name,
    confidence: confidence + 0.05,
  }
}

export function buildEvalItem(entity: HaEntity, confidence: number, t: Translate): HaEvalItem {
  if (entity.domain === 'scene' || entity.domain === 'script') {
    return buildSceneItem(entity, confidence, t)
  }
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

const OFF_WORDS = new Set(['off', 'kapat', 'kapa', '关闭', 'オフ', '消す'])
// `ac` is the diacritic-folded form of Turkish `aç` (turn on).
const ON_WORDS = new Set(['on', 'aç', 'ac', '打开', 'オン', '点ける'])
/** Destructive verbs — full keyword only (never a prefix match). */
const UNLOCK_WORDS = new Set(['unlock', 'kilitaç', 'kilitaç', 'kilitac', '開錠'])
const LOCK_WORDS = new Set(['lock', 'kilitle', '施錠'])
const COVER_OPEN_WORDS = new Set(['open', 'aç', 'ac', '開け'])
const COVER_CLOSE_WORDS = new Set(['close', 'kapat', '閉じ'])
const HVAC_ALIASES: Record<string, string> = {
  cool: 'cool',
  cold: 'cool',
  soğutma: 'cool',
  sogutma: 'cool',
  heat: 'heat',
  ısıtma: 'heat',
  isitma: 'heat',
  dry: 'dry',
  fan: 'fan_only',
  auto: 'auto',
}

function fold(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

function parseTrailingNumber(token: string): { value: number; kind: 'temp' | 'pct' } | null {
  const m = token.match(/^(-?\d+(?:[.,]\d+)?)\s*(%|°|º|c)?$/i)
  if (!m) return null
  const value = Number(m[1]!.replace(',', '.'))
  if (!Number.isFinite(value)) return null
  if (m[2] === '%') return { value, kind: 'pct' }
  return { value, kind: 'temp' }
}

/**
 * Parse omnibar command grammar (Spec 08). Returns command items when a trailing
 * verb/number is present; otherwise falls back to plain entity matches.
 */
export function parseCommand(query: string, entities: HaEntity[], t: Translate): HaEvalItem[] {
  const raw = query.trim()
  if (raw.length < MIN_QUERY_LENGTH) return []
  const tokens = raw.split(/\s+/).filter(Boolean)

  // Full-query scene/script match before verb parsing (`film mode`, `goodnight`).
  const sceneHits = matchEntities(
    entities.filter((e) => e.domain === 'scene' || e.domain === 'script'),
    raw
  )
  if (sceneHits.length && tokens.length >= 1) {
    const sceneItems = sceneHits.map((m) => buildSceneItem(m.entity, m.confidence, t))
    if (tokens.length < 2) return sceneItems
    // Prefer an exact/near-exact scene name over treating the last word as a verb.
    if (sceneHits[0]!.confidence >= 0.75) return sceneItems
  }

  if (tokens.length < 2) {
    return matchEntities(entities, raw).map((m) => buildEvalItem(m.entity, m.confidence, t))
  }

  const last = tokens[tokens.length - 1]!
  const lastFold = fold(last)
  const entityQuery = tokens.slice(0, -1).join(' ')
  const matches = matchEntities(entities, entityQuery)
  if (!matches.length) {
    return matchEntities(entities, raw).map((m) => buildEvalItem(m.entity, m.confidence, t))
  }

  const num = parseTrailingNumber(lastFold)
  const items: HaEvalItem[] = []

  for (const { entity, confidence } of matches) {
    if (entity.domain === 'lock') {
      if (UNLOCK_WORDS.has(lastFold)) {
        items.push({
          id: EXT_ID,
          title: t('omnibar.turnOn', { name: entity.name }),
          subtitle: stateLabel(entity, t),
          icon: entityIcon(entity),
          execute: {
            channel: 'ha:command',
            payload: { entityId: entity.entityId, domain: 'lock', service: 'unlock' },
          },
          toolQuery: entity.name,
          confidence: confidence + 0.05,
        })
        continue
      }
      if (LOCK_WORDS.has(lastFold)) {
        items.push({
          id: EXT_ID,
          title: t('omnibar.turnOff', { name: entity.name }),
          subtitle: stateLabel(entity, t),
          icon: entityIcon(entity),
          execute: {
            channel: 'ha:command',
            payload: { entityId: entity.entityId, domain: 'lock', service: 'lock' },
          },
          toolQuery: entity.name,
          confidence: confidence + 0.05,
        })
        continue
      }
      items.push(buildEvalItem(entity, confidence, t))
      continue
    }

    if (entity.domain === 'cover') {
      if (COVER_OPEN_WORDS.has(lastFold)) {
        items.push({
          id: EXT_ID,
          title: t('omnibar.turnOn', { name: entity.name }),
          subtitle: stateLabel(entity, t),
          icon: entityIcon(entity),
          execute: {
            channel: 'ha:command',
            payload: { entityId: entity.entityId, domain: 'cover', service: 'open_cover' },
          },
          toolQuery: entity.name,
          confidence: confidence + 0.05,
        })
        continue
      }
      if (COVER_CLOSE_WORDS.has(lastFold)) {
        items.push({
          id: EXT_ID,
          title: t('omnibar.turnOff', { name: entity.name }),
          subtitle: stateLabel(entity, t),
          icon: entityIcon(entity),
          execute: {
            channel: 'ha:command',
            payload: { entityId: entity.entityId, domain: 'cover', service: 'close_cover' },
          },
          toolQuery: entity.name,
          confidence: confidence + 0.05,
        })
        continue
      }
    }

    if (OFF_WORDS.has(lastFold) && entity.domain !== 'binary_sensor') {
      items.push({
        id: EXT_ID,
        title: t('omnibar.turnOff', { name: entity.name }),
        subtitle: stateLabel(entity, t),
        icon: entityIcon(entity),
        execute: {
          channel: 'ha:command',
          payload: {
            entityId: entity.entityId,
            domain: entity.domain === 'climate' ? 'climate' : entity.domain,
            service: 'turn_off',
          },
        },
        toolQuery: entity.name,
        confidence: confidence + 0.05,
      })
      continue
    }
    if (ON_WORDS.has(lastFold) && entity.domain !== 'binary_sensor' && entity.domain !== 'cover') {
      items.push({
        id: EXT_ID,
        title: t('omnibar.turnOn', { name: entity.name }),
        subtitle: stateLabel(entity, t),
        icon: entityIcon(entity),
        execute: {
          channel: 'ha:command',
          payload: {
            entityId: entity.entityId,
            domain: entity.domain === 'climate' ? 'climate' : entity.domain,
            service: 'turn_on',
          },
        },
        toolQuery: entity.name,
        confidence: confidence + 0.05,
      })
      continue
    }

    const hvac = HVAC_ALIASES[lastFold]
    if (hvac && entity.domain === 'climate') {
      items.push({
        id: EXT_ID,
        title: t('omnibar.setMode', { name: entity.name, mode: hvac }),
        subtitle: stateLabel(entity, t),
        icon: entityIcon(entity),
        execute: {
          channel: 'ha:command',
          payload: {
            entityId: entity.entityId,
            domain: 'climate',
            service: 'set_hvac_mode',
            data: { hvac_mode: hvac },
          },
        },
        toolQuery: entity.name,
        confidence: confidence + 0.05,
      })
      continue
    }

    if (num && entity.domain === 'climate' && num.kind === 'temp') {
      const min = typeof entity.attributes.min_temp === 'number' ? entity.attributes.min_temp : 7
      const max = typeof entity.attributes.max_temp === 'number' ? entity.attributes.max_temp : 35
      const clamped = Math.min(max, Math.max(min, num.value))
      const wasClamped = clamped !== num.value
      items.push({
        id: EXT_ID,
        title: t('omnibar.setTemp', {
          name: entity.name,
          temp: `${clamped}${entity.unit ? ` ${entity.unit}` : ' °C'}`,
        }),
        subtitle: wasClamped
          ? t('omnibar.clamped', { value: String(clamped) })
          : `${entity.attributes.temperature ?? '—'} → ${clamped}`,
        icon: entityIcon(entity),
        execute: {
          channel: 'ha:command',
          payload: {
            entityId: entity.entityId,
            domain: 'climate',
            service: 'set_temperature',
            data: { temperature: clamped },
          },
        },
        toolQuery: entity.name,
        confidence: confidence + 0.1,
      })
      continue
    }

    if (num && entity.domain === 'light' && num.kind === 'pct') {
      const clamped = Math.min(100, Math.max(0, Math.round(num.value)))
      items.push({
        id: EXT_ID,
        title: t('omnibar.setBrightness', { name: entity.name, pct: clamped }),
        subtitle: stateLabel(entity, t),
        icon: entityIcon(entity),
        execute: {
          channel: 'ha:command',
          payload: {
            entityId: entity.entityId,
            domain: 'light',
            service: 'turn_on',
            data: { brightness_pct: clamped },
          },
        },
        toolQuery: entity.name,
        confidence: confidence + 0.1,
      })
      continue
    }

    if (num && entity.domain === 'cover' && num.kind === 'pct') {
      const clamped = Math.min(100, Math.max(0, Math.round(num.value)))
      items.push({
        id: EXT_ID,
        title: t('omnibar.setCover', { name: entity.name, pct: clamped }),
        subtitle: stateLabel(entity, t),
        icon: entityIcon(entity),
        execute: {
          channel: 'ha:command',
          payload: {
            entityId: entity.entityId,
            domain: 'cover',
            service: 'set_cover_position',
            data: { position: clamped },
          },
        },
        toolQuery: entity.name,
        confidence: confidence + 0.1,
      })
      continue
    }

    const mediaVerb = fold(last)
    if (entity.domain === 'media_player') {
      const mediaMap: Record<string, string> = {
        pause: 'media_pause',
        play: 'media_play',
        next: 'media_next_track',
        previous: 'media_previous_track',
        prev: 'media_previous_track',
      }
      const service = mediaMap[mediaVerb]
      if (service) {
        items.push({
          id: EXT_ID,
          title: t('omnibar.media', { name: entity.name, action: mediaVerb }),
          subtitle: stateLabel(entity, t),
          icon: entityIcon(entity),
          execute: {
            channel: 'ha:command',
            payload: { entityId: entity.entityId, domain: 'media_player', service },
          },
          toolQuery: entity.name,
          confidence: confidence + 0.05,
        })
        continue
      }
    }

    items.push(buildEvalItem(entity, confidence, t))
  }

  if (!items.length) {
    return matchEntities(entities, raw).map((m) => buildEvalItem(m.entity, m.confidence, t))
  }
  return items.sort((a, b) => b.confidence - a.confidence).slice(0, MAX_RESULTS)
}
