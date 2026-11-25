import { DEFAULT_SETTINGS, type HealthSettings } from '../types.ts'

export function normalizeSettings(raw: Record<string, unknown>): HealthSettings {
  const keep = typeof raw.keepHistory === 'boolean' ? raw.keepHistory : DEFAULT_SETTINGS.keepHistory
  let capacityWarnPct = DEFAULT_SETTINGS.capacityWarnPct
  if (typeof raw.capacityWarnPct === 'number' && Number.isFinite(raw.capacityWarnPct)) {
    capacityWarnPct = Math.min(99, Math.max(50, Math.round(raw.capacityWarnPct)))
  }
  return { keepHistory: keep, capacityWarnPct }
}
