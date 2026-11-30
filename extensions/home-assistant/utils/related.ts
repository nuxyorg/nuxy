import type { HaEntity, HaRelatedMetric } from '../types.ts'

const METRIC_DOMAINS = new Set(['sensor', 'binary_sensor'])

/** Prefer this display order when present (AC metrics + plug energy). */
const METRIC_ORDER = [
  'air_quality',
  'volume',
  'pm10',
  'pm2_5',
  'pm1',
  'power',
  'energy_today',
  'energy_month',
  'energy',
  'energy_difference',
  'power_energy',
  'energy_saved',
  'humidity',
  'temperature',
  'signal',
  'rssi',
]

/** Parents that can own sibling sensor / binary_sensor metrics. */
const RELATED_PARENT_DOMAINS = new Set(['climate', 'switch', 'light', 'binary_sensor'])

/** EPA-ish 24h breakpoints — above these we surface a collapsed warning. */
const PM_WARN_THRESHOLD: Record<string, number> = {
  pm1: 25,
  pm2_5: 35,
  pm25: 35,
  'pm2.5': 35,
  pm10: 50,
  air_quality: 50, // CAQI / similar 0–100 scales
  aqi: 100,
  caqi: 50,
}

/** Serious labels only — "moderate" is noisy for a collapsed warning. */
const BAD_ENUM =
  /^(poor|bad|high|very_?high|unhealthy(?:_for_sensitive_groups)?|very_?unhealthy|hazardous|severe)$/i

export interface ClimateMetricWarning {
  key: string
  name: string
  display: string
}

export function climateObjectId(entityId: string): string {
  const i = entityId.indexOf('.')
  return i >= 0 ? entityId.slice(i + 1) : entityId
}

export function relatedMetricKey(entityId: string, objectId: string): string {
  const id = climateObjectId(entityId)
  const prefix = `${objectId}_`
  return id.startsWith(prefix) ? id.slice(prefix.length) : id
}

export function relatedMetricLabel(climateName: string, entityName: string): string {
  const prefix = `${climateName} `
  if (entityName.startsWith(prefix)) return entityName.slice(prefix.length)
  return entityName
}

export function formatRelatedState(state: string, unit?: string): string {
  if (state === 'unavailable' || state === 'unknown') return '—'
  const n = Number(state)
  let value = state
  if (Number.isFinite(n)) {
    value = Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100)
  }
  return unit ? `${value} ${unit}` : value
}

function metricRank(key: string): number {
  const i = METRIC_ORDER.indexOf(key)
  return i >= 0 ? i : 1000
}

/** Sensors/binary_sensors that share a parent's object-id prefix. */
export function relatedMetricsFor(parent: HaEntity, all: HaEntity[]): HaRelatedMetric[] {
  const objectId = climateObjectId(parent.entityId)
  const prefix = `${objectId}_`

  return all
    .filter((e) => METRIC_DOMAINS.has(e.domain))
    .filter((e) => e.entityId !== parent.entityId)
    .filter((e) => {
      const id = climateObjectId(e.entityId)
      return id.startsWith(prefix)
    })
    .filter((e) => e.state !== 'unavailable' && e.state !== 'unknown')
    .map((e) => {
      const key = relatedMetricKey(e.entityId, objectId)
      return {
        entityId: e.entityId,
        key,
        name: relatedMetricLabel(parent.name, e.name),
        state: e.state,
        unit: e.unit,
        display: formatRelatedState(e.state, e.unit),
      }
    })
    .sort((a, b) => {
      const ra = metricRank(a.key)
      const rb = metricRank(b.key)
      if (ra !== rb) return ra - rb
      return a.name.localeCompare(b.name)
    })
}

/** @deprecated Prefer `relatedMetricsFor` — kept for existing AC call sites/tests. */
export function relatedClimateMetrics(climate: HaEntity, all: HaEntity[]): HaRelatedMetric[] {
  return relatedMetricsFor(climate, all)
}

/**
 * Attaches sibling sensors onto climate / switch / light / binary_sensor parents and
 * removes those sensors from the flat list so they are not duplicated as tiles.
 */
export function attachRelatedMetrics(entities: HaEntity[], all: HaEntity[]): HaEntity[] {
  const withRelated = entities.map((e) => {
    if (!RELATED_PARENT_DOMAINS.has(e.domain)) return e
    const related = relatedMetricsFor(e, all)
    return related.length ? { ...e, related } : e
  })
  const folded = new Set(withRelated.flatMap((e) => (e.related ?? []).map((m) => m.entityId)))
  return withRelated.filter((e) => !folded.has(e.entityId))
}

/** Climate-only attach (does not strip sensors from the list). Prefer `attachRelatedMetrics`. */
export function attachClimateRelated(entities: HaEntity[], all: HaEntity[]): HaEntity[] {
  return entities.map((e) => {
    if (e.domain !== 'climate') return e
    const related = relatedMetricsFor(e, all)
    return related.length ? { ...e, related } : e
  })
}

/** Pretty-print energy Wh as kWh when the value is large enough. */
export function formatEnergyDisplay(state: string, unit?: string): string {
  const u = (unit ?? '').trim().toLowerCase()
  const n = Number(state)
  if (
    (u === 'wh' || u === 'watt-hour' || u === 'watt_hour') &&
    Number.isFinite(n) &&
    Math.abs(n) >= 1000
  ) {
    const kwh = Math.round((n / 1000) * 100) / 100
    return `${kwh} kWh`
  }
  return formatRelatedState(state, unit)
}

export interface RelatedDetailRow {
  key: string
  name: string
  display: string
}

/** Labeled rows for every folded sensor on a tile (plugs, door, …). */
export function relatedDetailRows(entity: HaEntity): RelatedDetailRow[] {
  return (entity.related ?? []).map((m) => ({
    key: m.key,
    name: m.name,
    display:
      m.key === 'energy_month' || m.key === 'energy_today' || m.key === 'energy'
        ? formatEnergyDisplay(m.state, m.unit)
        : m.display,
  }))
}

/** Compact power / today-energy line (omnibar / short labels). */
export function switchRelatedSummary(entity: HaEntity): string | null {
  const rows = relatedDetailRows(entity)
  if (rows.length === 0) return null
  const power = rows.find((m) => m.key === 'power')
  const today = rows.find((m) => m.key === 'energy_today')
  const parts: string[] = []
  if (power) parts.push(power.display)
  if (today) parts.push(today.display)
  if (parts.length) return parts.join(' · ')
  return rows
    .slice(0, 2)
    .map((m) => m.display)
    .join(' · ')
}

function normalizeMetricKey(key: string): string {
  return key.toLowerCase().replace(/-/g, '_')
}

function isAirQualityKey(key: string): boolean {
  const k = normalizeMetricKey(key)
  if (k in PM_WARN_THRESHOLD) return true
  if (/^pm\d/.test(k)) return true
  if (k.includes('air_quality') || k.includes('aqi') || k.includes('caqi')) return true
  if (k.includes('health') || k.includes('concern')) return true
  return false
}

function metricIsConcerning(metric: HaRelatedMetric): boolean {
  const key = normalizeMetricKey(metric.key)
  if (!isAirQualityKey(key)) return false

  const raw = metric.state.trim()
  if (BAD_ENUM.test(raw.replace(/\s+/g, '_'))) return true

  const n = Number(raw)
  if (!Number.isFinite(n)) return false

  const direct = PM_WARN_THRESHOLD[key]
  if (direct != null) return n > direct

  // pm2_5_density → use pm2_5 threshold; pm10_health skipped (non-numeric path above)
  for (const [prefix, threshold] of Object.entries(PM_WARN_THRESHOLD)) {
    if (key.startsWith(prefix)) return n > threshold
  }
  if (/^pm\d/.test(key)) return n > 35
  return false
}

/** Air-quality issues worth a one-line warning when the full sensor grid is hidden. */
export function climateMetricWarnings(metrics: HaRelatedMetric[]): ClimateMetricWarning[] {
  return metrics.filter(metricIsConcerning).map((m) => ({
    key: m.key,
    name: m.name,
    display: BAD_ENUM.test(m.state.trim().replace(/\s+/g, '_')) ? m.state : m.display,
  }))
}

export function formatClimateWarningsLine(warnings: ClimateMetricWarning[]): string {
  return warnings.map((w) => `${w.name} ${w.display}`).join(' · ')
}
