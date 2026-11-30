import type { HaActionId, HaEntity, HaServiceCall } from '../types.ts'

export const DEFAULT_DOMAINS = new Set([
  'light',
  'switch',
  'climate',
  'cover',
  'fan',
  'lock',
  'input_boolean',
  'sensor',
  'binary_sensor',
  'scene',
  'script',
  'media_player',
])

const TOGGLE_DOMAINS = new Set(['light', 'switch', 'fan', 'input_boolean'])
const READ_ONLY_DOMAINS = new Set(['sensor', 'binary_sensor'])

export function parseDomainAllowlist(raw: string | null | undefined): Set<string> {
  if (raw == null || !raw.trim()) return new Set(DEFAULT_DOMAINS)
  const parts = raw
    .split(',')
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean)
  return parts.length > 0 ? new Set(parts) : new Set(DEFAULT_DOMAINS)
}

export function domainFromEntityId(entityId: string): string {
  const i = entityId.indexOf('.')
  return i >= 0 ? entityId.slice(0, i) : entityId
}

export function filterEntities(
  entities: HaEntity[],
  domains: Set<string>,
  query?: string
): HaEntity[] {
  const q = query?.trim().toLowerCase() ?? ''
  return (
    entities
      .filter((e) => domains.has(e.domain))
      // Drop forever-unknown ghosts; keep `unavailable` so problem rules can flag them.
      .filter((e) => e.state !== 'unknown')
      .filter((e) => {
        if (!q) return true
        return (
          e.name.toLowerCase().includes(q) ||
          e.entityId.toLowerCase().includes(q) ||
          e.domain.toLowerCase().includes(q)
        )
      })
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name))
  )
}

export function actionsForDomain(domain: string): HaActionId[] {
  if (READ_ONLY_DOMAINS.has(domain)) return []
  if (TOGGLE_DOMAINS.has(domain)) return ['toggle', 'turnOn', 'turnOff']
  if (domain === 'lock') return ['toggle', 'lock', 'unlock']
  if (domain === 'cover') return ['open', 'close', 'stop']
  if (domain === 'climate') return ['warmer', 'cooler', 'turnOn', 'turnOff']
  if (domain === 'scene' || domain === 'script') return ['turnOn']
  if (domain === 'media_player') return ['toggle', 'turnOn', 'turnOff']
  return ['toggle']
}

export function climateTemperatureStep(attributes: Record<string, unknown>): number {
  const step = attributes.target_temp_step
  return typeof step === 'number' && step > 0 ? step : 1
}

export function nextClimateTemperature(attributes: Record<string, unknown>, delta: number): number {
  const current = attributes.temperature
  const base = typeof current === 'number' ? current : 20
  const next = base + delta
  const min =
    typeof attributes.min_temp === 'number' ? attributes.min_temp : Number.NEGATIVE_INFINITY
  const max =
    typeof attributes.max_temp === 'number' ? attributes.max_temp : Number.POSITIVE_INFINITY
  return Math.min(max, Math.max(min, next))
}

/** Reads HA list attributes like `hvac_modes` / `fan_modes` / `preset_modes`. */
export function climateStringList(attributes: Record<string, unknown>, key: string): string[] {
  const raw = attributes[key]
  if (!Array.isArray(raw)) return []
  return raw.filter((v): v is string => typeof v === 'string' && v.length > 0)
}

export function buildServiceCall(entity: HaEntity, action: HaActionId): HaServiceCall {
  const { entityId, domain, state, attributes } = entity
  const data: Record<string, unknown> = { entity_id: entityId }

  if (domain === 'lock') {
    if (action === 'toggle') {
      return {
        domain: 'lock',
        service: state === 'locked' ? 'unlock' : 'lock',
        data,
      }
    }
    if (action === 'lock' || action === 'unlock') {
      return { domain: 'lock', service: action, data }
    }
  }

  if (domain === 'cover') {
    const map: Record<string, string> = {
      open: 'open_cover',
      close: 'close_cover',
      stop: 'stop_cover',
    }
    if (action in map) {
      return { domain: 'cover', service: map[action]!, data }
    }
  }

  if (domain === 'climate' && (action === 'warmer' || action === 'cooler')) {
    const step = climateTemperatureStep(attributes)
    const temperature = nextClimateTemperature(attributes, action === 'warmer' ? step : -step)
    return {
      domain: 'climate',
      service: 'set_temperature',
      data: { ...data, temperature },
    }
  }

  if (domain === 'climate') {
    if (action === 'turnOn') return { domain: 'climate', service: 'turn_on', data }
    if (action === 'turnOff') return { domain: 'climate', service: 'turn_off', data }
  }

  if (domain === 'media_player') {
    if (action === 'toggle') return { domain: 'media_player', service: 'media_play_pause', data }
    if (action === 'turnOn') return { domain: 'media_player', service: 'media_play', data }
    if (action === 'turnOff') return { domain: 'media_player', service: 'media_pause', data }
  }

  if (TOGGLE_DOMAINS.has(domain)) {
    if (action === 'toggle') return { domain, service: 'toggle', data }
    if (action === 'turnOn') return { domain, service: 'turn_on', data }
    if (action === 'turnOff') return { domain, service: 'turn_off', data }
  }

  if (action === 'toggle') {
    return { domain: 'homeassistant', service: 'toggle', data }
  }
  if (action === 'turnOn') {
    return { domain: 'homeassistant', service: 'turn_on', data }
  }
  if (action === 'turnOff') {
    return { domain: 'homeassistant', service: 'turn_off', data }
  }

  throw new Error(`Unsupported action "${action}" for domain "${domain}"`)
}

/** Primary Enter action for a domain. Climate Enter opens the in-card detail UI. */
export function primaryAction(entity: HaEntity): HaActionId | null {
  if (entity.domain === 'climate') return null
  if (READ_ONLY_DOMAINS.has(entity.domain)) return null
  if (entity.domain === 'cover') return 'open'
  if (entity.domain === 'scene' || entity.domain === 'script') return 'turnOn'
  if (entity.domain === 'media_player') return 'toggle'
  return actionsForDomain(entity.domain)[0] ?? 'toggle'
}

export function formatEntityMeta(entity: HaEntity): string {
  if (entity.domain === 'sensor') {
    return entity.unit ? `${entity.state} ${entity.unit}` : entity.state
  }

  if (entity.domain === 'binary_sensor') {
    const deviceClass = entity.attributes.device_class
    if (deviceClass === 'door' || deviceClass === 'window' || deviceClass === 'garage_door') {
      return entity.state === 'on' ? 'open' : 'closed'
    }
    if (deviceClass === 'battery') {
      return entity.state === 'on' ? 'low' : 'ok'
    }
    return entity.state
  }

  const parts: string[] = [entity.domain]

  if (entity.domain === 'climate') {
    const current = entity.attributes.current_temperature
    const target = entity.attributes.temperature
    const unit = entity.unit ? ` ${entity.unit}` : ''
    parts.push(entity.state)
    if (typeof current === 'number' && typeof target === 'number') {
      parts.push(`${current}→${target}${unit}`)
    } else if (typeof target === 'number') {
      parts.push(`${target}${unit}`)
    }
    return parts.join(' · ')
  }

  if (entity.domain === 'media_player') {
    const title =
      typeof entity.attributes.media_title === 'string' ? entity.attributes.media_title : ''
    const artist =
      typeof entity.attributes.media_artist === 'string' ? entity.attributes.media_artist : ''
    const line = [title, artist].filter(Boolean).join(' — ')
    return line || entity.state
  }

  const state = entity.unit ? `${entity.state} ${entity.unit}` : entity.state
  parts.push(state)
  return parts.join(' · ')
}

export function parseRefreshSeconds(raw: string | null | undefined): number {
  const n = Number(raw ?? '0')
  if (!Number.isFinite(n) || n < 0) return 0
  return Math.floor(n)
}
