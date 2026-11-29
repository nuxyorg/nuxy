import type { HaEntity } from '../types.ts'
import { climateObjectId, relatedMetricLabel } from './related.ts'
import { HIDDEN_EXTRAS } from './ac-extras.ts'

/** Domains folded into a climate card when they belong to the same device. */
const LINKABLE_DOMAINS = new Set(['switch', 'light', 'fan', 'input_boolean'])

/**
 * Keeps every AC in one place: climate cards come first (relative order kept),
 * and on/off siblings sharing the climate's object-id prefix (display light,
 * beep, ionizer switches…) move into the card as `linked` controls.
 */
export function groupClimateDevices(entities: HaEntity[]): HaEntity[] {
  const climates = entities.filter((e) => e.domain === 'climate')
  if (climates.length === 0) return entities

  // Longest prefix wins so `climate.ac` does not steal `climate.ac_2`'s switches.
  const prefixes = climates
    .map((c) => ({ id: c.entityId, prefix: `${climateObjectId(c.entityId)}_` }))
    .sort((a, b) => b.prefix.length - a.prefix.length)

  const linkedBy = new Map<string, HaEntity[]>()
  const rest: HaEntity[] = []
  for (const e of entities) {
    if (e.domain === 'climate') continue
    const owner = LINKABLE_DOMAINS.has(e.domain)
      ? prefixes.find((p) => climateObjectId(e.entityId).startsWith(p.prefix))
      : undefined
    if (!owner) {
      rest.push(e)
      continue
    }
    const list = linkedBy.get(owner.id) ?? []
    list.push(e)
    linkedBy.set(owner.id, list)
  }

  const grouped = climates.map((c) => {
    const linked = linkedBy.get(c.entityId)
    if (!linked?.length) return c
    return {
      ...c,
      linked: linked.map((l) => ({ ...l, name: relatedMetricLabel(c.name, l.name) })),
    }
  })
  return [...grouped, ...rest]
}

function nameMatches(e: HaEntity, q: string): boolean {
  return (
    e.name.toLowerCase().includes(q) ||
    e.entityId.toLowerCase().includes(q) ||
    e.domain.toLowerCase().includes(q)
  )
}

/** Query match that also looks inside a climate card's linked controls. */
export function entityMatchesQuery(entity: HaEntity, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  return nameMatches(entity, q) || (entity.linked ?? []).some((l) => nameMatches(l, q))
}

function applyPatch(e: HaEntity, patch: Partial<HaEntity>): HaEntity {
  return {
    ...e,
    ...patch,
    attributes: patch.attributes ? { ...e.attributes, ...patch.attributes } : e.attributes,
  }
}

/** Immutably patches an entity by id, including ones nested in `linked` / `extras`. */
export function patchEntity(
  entities: HaEntity[],
  entityId: string,
  patch: Partial<HaEntity>
): HaEntity[] {
  return entities.map((e) => {
    if (e.entityId === entityId) return applyPatch(e, patch)
    const inLinked = e.linked?.some((l) => l.entityId === entityId)
    const inExtras = e.extras?.some((x) => x.entityId === entityId)
    if (!inLinked && !inExtras) return e
    const swap = (l: HaEntity): HaEntity => (l.entityId === entityId ? applyPatch(l, patch) : l)
    return {
      ...e,
      ...(inLinked ? { linked: e.linked!.map(swap) } : {}),
      ...(inExtras ? { extras: e.extras!.map(swap) } : {}),
    }
  })
}

/**
 * Attaches SmartThings Extras entities (ids from the HA integration) to the AC whose
 * object id they extend — regardless of the domain allowlist. The raw-status dump is
 * left out. Callers keep these ids out of `linked`/`related`/tiles.
 */
export function attachClimateExtras(
  entities: HaEntity[],
  all: HaEntity[],
  extrasIds: Set<string>
): HaEntity[] {
  if (extrasIds.size === 0) return entities
  const extras = all.filter((e) => extrasIds.has(e.entityId))
  return entities.map((c) => {
    if (c.domain !== 'climate') return c
    const prefix = `${climateObjectId(c.entityId)}_`
    const own = extras.filter((x) => {
      const id = climateObjectId(x.entityId)
      return id.startsWith(prefix) && !HIDDEN_EXTRAS.has(id.slice(prefix.length))
    })
    return own.length ? { ...c, extras: own } : c
  })
}
