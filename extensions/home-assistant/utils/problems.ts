import type { HaEntity, HaRelatedMetric } from '../types.ts'
import { filterAlert } from './ac-extras.ts'

export type ProblemSeverity = 'warning' | 'critical'

export type ProblemAction = { kind: 'resetFilter'; entityId: string } | { kind: 'none' }

export interface Problem {
  id: 'filter' | 'unavailable' | 'battery' | 'abnormalTemp' | 'doorOpen' | 'plugOffWatts'
  severity: ProblemSeverity
  titleKey: string
  detailKey: string
  detailVars?: Record<string, string | number>
  entityId: string
  /** Fingerprint of the current condition; acknowledge hides until this changes. */
  value: string
  action?: ProblemAction
}

export interface WarnSettings {
  batteryLow: number
  batteryCritical: number
  doorOpenMinutes: number
  plugOffWatts: number
  tempMin: number
  tempMax: number
  tempJump: number
  unavailableSeconds: number
  enabled: Record<Problem['id'], boolean>
}

export const DEFAULT_WARN_SETTINGS: WarnSettings = {
  batteryLow: 15,
  batteryCritical: 5,
  doorOpenMinutes: 15,
  plugOffWatts: 5,
  tempMin: 10,
  tempMax: 35,
  tempJump: 4,
  unavailableSeconds: 60,
  enabled: {
    filter: true,
    unavailable: true,
    battery: true,
    abnormalTemp: true,
    doorOpen: true,
    plugOffWatts: true,
  },
}

export type HistoryPoint = { t: number; v: number }

export interface ProblemsContext {
  now: number
  settings: WarnSettings
  history?: HistoryPoint[]
  /** °F installs: convert absolute bands / jump from °C defaults. */
  tempUnit?: '°C' | '°F'
}

const SEVERITY_RANK: Record<ProblemSeverity, number> = { critical: 2, warning: 1 }

function enabled(settings: WarnSettings, id: Problem['id']): boolean {
  return settings.enabled[id] !== false
}

/** Convert a °C threshold into the entity's display unit. */
function fromC(value: number, unit: '°C' | '°F' | undefined): number {
  return unit === '°F' ? (value * 9) / 5 + 32 : value
}

/** °C delta → same magnitude in the entity unit (°F uses ×9/5, not an absolute convert). */
function deltaFromC(deltaC: number, unit: '°C' | '°F' | undefined): number {
  return unit === '°F' ? (deltaC * 9) / 5 : deltaC
}

function batteryRelated(related: HaRelatedMetric[] | undefined): HaRelatedMetric | null {
  if (!related) return null
  for (const m of related) {
    if (m.key === 'battery' || /battery/i.test(m.entityId) || /battery/i.test(m.name)) return m
  }
  return null
}

function powerWatts(related: HaRelatedMetric[] | undefined): number | null {
  if (!related) return null
  for (const m of related) {
    if (m.key !== 'power' && !/power/i.test(m.entityId) && !/power/i.test(m.name)) continue
    const n = Number(m.state)
    if (!Number.isFinite(n)) continue
    const unit = (m.unit ?? '').toLowerCase()
    if (unit === 'kw') return n * 1000
    return n
  }
  return null
}

function isDoor(entity: HaEntity): boolean {
  if (entity.domain !== 'binary_sensor') return false
  const dc = String(entity.attributes.device_class ?? '')
  return dc === 'door' || dc === 'garage_door' || /door/i.test(entity.entityId)
}

function doorOpen(entity: HaEntity): boolean {
  const s = entity.state.toLowerCase()
  return s === 'on' || s === 'open'
}

/** Pure rules → problems for one (possibly grouped) entity. */
export function problemsForEntity(entity: HaEntity, ctx: ProblemsContext): Problem[] {
  const { now, settings } = ctx
  const out: Problem[] = []

  if (enabled(settings, 'filter') && entity.domain === 'climate') {
    const alert = filterAlert(entity)
    if (alert) {
      out.push({
        id: 'filter',
        severity: 'warning',
        titleKey: 'problems.filter.title',
        detailKey: 'problems.filter.detail',
        detailVars: {
          status: alert.status,
          usage: alert.usage != null ? ` · ${alert.usage}%` : '',
        },
        entityId: entity.entityId,
        value: `${alert.status}:${alert.usage ?? ''}`,
        action: alert.resetEntityId
          ? { kind: 'resetFilter', entityId: alert.resetEntityId }
          : { kind: 'none' },
      })
    }
  }

  if (enabled(settings, 'unavailable') && entity.state === 'unavailable') {
    const since = entity.lastChangedMs
    const aged = since == null || now - since >= settings.unavailableSeconds * 1000
    if (aged) {
      out.push({
        id: 'unavailable',
        severity: 'warning',
        titleKey: 'problems.unavailable.title',
        detailKey: 'problems.unavailable.detail',
        entityId: entity.entityId,
        value: String(since ?? 'unavailable'),
      })
    }
  }

  if (enabled(settings, 'battery')) {
    const bat = batteryRelated(entity.related)
    if (bat) {
      const pct = Number(bat.state)
      if (Number.isFinite(pct)) {
        if (pct < settings.batteryCritical) {
          out.push({
            id: 'battery',
            severity: 'critical',
            titleKey: 'problems.battery.title',
            detailKey: 'problems.battery.detail',
            detailVars: { value: pct },
            entityId: entity.entityId,
            value: String(pct),
          })
        } else if (pct < settings.batteryLow) {
          out.push({
            id: 'battery',
            severity: 'warning',
            titleKey: 'problems.battery.title',
            detailKey: 'problems.battery.detail',
            detailVars: { value: pct },
            entityId: entity.entityId,
            value: String(pct),
          })
        }
      }
    }
  }

  if (enabled(settings, 'doorOpen') && isDoor(entity) && doorOpen(entity)) {
    const since = entity.lastChangedMs
    const openMs = settings.doorOpenMinutes * 60_000
    if (since != null && now - since >= openMs) {
      out.push({
        id: 'doorOpen',
        severity: 'warning',
        titleKey: 'problems.doorOpen.title',
        detailKey: 'problems.doorOpen.detail',
        detailVars: { minutes: settings.doorOpenMinutes },
        entityId: entity.entityId,
        value: String(since),
      })
    }
  }

  if (enabled(settings, 'plugOffWatts') && entity.domain === 'switch' && entity.state === 'off') {
    const watts = powerWatts(entity.related)
    if (watts != null && watts > settings.plugOffWatts) {
      out.push({
        id: 'plugOffWatts',
        severity: 'warning',
        titleKey: 'problems.plugOffWatts.title',
        detailKey: 'problems.plugOffWatts.detail',
        detailVars: { watts: Math.round(watts) },
        entityId: entity.entityId,
        value: String(watts),
      })
    }
  }

  if (enabled(settings, 'abnormalTemp') && ctx.history && ctx.history.length >= 2) {
    const unit = ctx.tempUnit
    const min = fromC(settings.tempMin, unit)
    const max = fromC(settings.tempMax, unit)
    const jump = deltaFromC(settings.tempJump, unit)
    const latest = ctx.history[ctx.history.length - 1]!
    const v = latest.v
    let reason: string | null = null
    if (v < min || v > max) reason = 'band'
    else {
      const values = ctx.history.map((p) => p.v)
      const mean = values.reduce((a, b) => a + b, 0) / values.length
      const variance =
        values.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, values.length - 1)
      const sigma = Math.sqrt(variance)
      if (sigma > 0 && Math.abs(v - mean) > 3 * sigma) reason = 'sigma'
      else {
        const window = ctx.history.filter((p) => latest.t - p.t <= 30 * 60_000)
        if (window.length >= 2) {
          const first = window[0]!.v
          if (Math.abs(v - first) > jump) reason = 'jump'
        }
      }
    }
    if (reason) {
      out.push({
        id: 'abnormalTemp',
        severity: 'warning',
        titleKey: 'problems.abnormalTemp.title',
        detailKey: 'problems.abnormalTemp.detail',
        detailVars: { value: v, reason },
        entityId: entity.entityId,
        value: `${reason}:${v}`,
      })
    }
  }

  out.sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity])
  return out
}

export function problemBadge(
  problems: Problem[]
): { severity: ProblemSeverity; count: number } | null {
  if (!problems.length) return null
  return { severity: problems[0]!.severity, count: problems.length }
}

export function valueHash(problem: Problem): string {
  return problem.value
}

export function acknowledgeKey(problem: Problem): string {
  return `${problem.entityId}::${problem.id}::${problem.value}`
}

export function isAcknowledged(problem: Problem, acked: ReadonlySet<string>): boolean {
  return acked.has(acknowledgeKey(problem))
}

export function visibleProblems(problems: Problem[], acked: ReadonlySet<string>): Problem[] {
  return problems.filter((p) => !isAcknowledged(p, acked))
}

/** Parse warn.* settings from the flat settings store (missing → defaults). */
export function parseWarnSettings(read: (key: string) => unknown): WarnSettings {
  const num = (key: string, fallback: number): number => {
    const raw = read(`warn.${key}`)
    const n = Number(raw)
    return Number.isFinite(n) ? n : fallback
  }
  const on = (id: Problem['id']): boolean => {
    const raw = read(`warn.enable.${id}`)
    if (raw === false || raw === 'false' || raw === '0') return false
    return true
  }
  return {
    batteryLow: num('batteryLow', DEFAULT_WARN_SETTINGS.batteryLow),
    batteryCritical: num('batteryCritical', DEFAULT_WARN_SETTINGS.batteryCritical),
    doorOpenMinutes: num('doorOpenMinutes', DEFAULT_WARN_SETTINGS.doorOpenMinutes),
    plugOffWatts: num('plugOffWatts', DEFAULT_WARN_SETTINGS.plugOffWatts),
    tempMin: num('tempMin', DEFAULT_WARN_SETTINGS.tempMin),
    tempMax: num('tempMax', DEFAULT_WARN_SETTINGS.tempMax),
    tempJump: num('tempJump', DEFAULT_WARN_SETTINGS.tempJump),
    unavailableSeconds: num('unavailableSeconds', DEFAULT_WARN_SETTINGS.unavailableSeconds),
    enabled: {
      filter: on('filter'),
      unavailable: on('unavailable'),
      battery: on('battery'),
      abnormalTemp: on('abnormalTemp'),
      doorOpen: on('doorOpen'),
      plugOffWatts: on('plugOffWatts'),
    },
  }
}

export function tempUnitOf(entity: HaEntity): '°C' | '°F' | undefined {
  const u = (entity.unit ?? String(entity.attributes.unit_of_measurement ?? '')).trim()
  if (u === '°F' || u.toLowerCase() === 'f' || u === 'F') return '°F'
  if (u === '°C' || u.toLowerCase() === 'c' || u === 'C') return '°C'
  return undefined
}
