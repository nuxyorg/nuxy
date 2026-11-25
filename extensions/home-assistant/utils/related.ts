import type { HaEntity, HaRelatedMetric } from '../types.ts'

const METRIC_DOMAINS = new Set(['sensor', 'binary_sensor'])

/** Prefer this display order when present (matches SmartThings AC device page). */
const METRIC_ORDER = [
  'air_quality',
  'volume',
  'pm10',
  'pm2_5',
  'pm1',
  'energy',
  'power',
  'energy_difference',
  'power_energy',
  'energy_saved',
  'humidity',
  'temperature',
]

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

/** Sensors/binary_sensors that share the climate entity's object-id prefix. */
export function relatedClimateMetrics(climate: HaEntity, all: HaEntity[]): HaRelatedMetric[] {
  const objectId = climateObjectId(climate.entityId)
  const prefix = `${objectId}_`

  return all
    .filter((e) => METRIC_DOMAINS.has(e.domain))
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
        name: relatedMetricLabel(climate.name, e.name),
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

export function attachClimateRelated(entities: HaEntity[], all: HaEntity[]): HaEntity[] {
  return entities.map((e) => {
    if (e.domain !== 'climate') return e
    const related = relatedClimateMetrics(e, all)
    return related.length ? { ...e, related } : e
  })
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
