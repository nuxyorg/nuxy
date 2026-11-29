import type { HaEntity } from '../types.ts'
import { climateStringList } from './domains.ts'
import { availablePresets } from './ac-extras.ts'

/** Presets only Samsung WindFree ACs (SmartThings integration) report. */
const WIND_FREE_SIGNATURE = ['wind_free', 'wind_free_sleep', 'dry_comfort']

/** Operating modes in the order the Samsung app shows them; `off` lives on the power button. */
const MODE_ORDER = ['auto', 'cool', 'dry', 'fan_only', 'heat']

/**
 * Presets that work per HVAC mode on Samsung WindFree units (checked on the device).
 * Modes not listed accept every preset. `none` is always allowed (turns a preset off).
 */
const SAMSUNG_PRESET_RULES: Record<string, string[]> = {
  // Purify: only WindFree can be switched on.
  fan_only: ['wind_free'],
  // Heat: Fast (boost), Quiet and Eco (HA reports Samsung's Eco as `smart`).
  heat: ['boost', 'quiet', 'smart'],
}

export function isSamsungWindFree(entity: HaEntity): boolean {
  const presets = climateStringList(entity.attributes, 'preset_modes')
  return WIND_FREE_SIGNATURE.some((p) => presets.includes(p))
}

export interface AcMode {
  /** HA hvac mode sent to `climate.set_hvac_mode`. */
  mode: string
  /** Label key under `climate.modes.*` (Samsung calls `fan_only` Purify). */
  label: string
}

export function acModes(entity: HaEntity): AcMode[] {
  const available = climateStringList(entity.attributes, 'hvac_modes')
  const samsung = isSamsungWindFree(entity)
  const known = MODE_ORDER.filter((m) => available.includes(m))
  const extra = available.filter((m) => m !== 'off' && !MODE_ORDER.includes(m))
  return [...known, ...extra].map((mode) => ({
    mode,
    label: mode === 'fan_only' ? (samsung ? 'purify' : 'fan') : mode,
  }))
}

export interface PresetOption {
  mode: string
  allowed: boolean
  active: boolean
}

export function presetOptions(entity: HaEntity): PresetOption[] {
  const presets = climateStringList(entity.attributes, 'preset_modes')
  const current = entity.attributes.preset_mode
  // The device's own list (SmartThings Extras) wins over the built-in Samsung rules.
  const reported = availablePresets(entity)
  const rule =
    reported ?? (isSamsungWindFree(entity) ? SAMSUNG_PRESET_RULES[entity.state] : undefined)
  return presets.map((mode) => ({
    mode,
    allowed: mode === 'none' || !rule || rule.includes(mode),
    active: mode === current,
  }))
}

export type PresetPresentation =
  | { kind: 'none' }
  | { kind: 'menu' }
  | { kind: 'toggle'; mode: string }

/** One usable preset (Purify → WindFree) is a plain on/off toggle; more is a menu. */
export function presetPresentation(entity: HaEntity): PresetPresentation {
  const options = presetOptions(entity)
  if (options.length === 0) return { kind: 'none' }
  const usable = options.filter((o) => o.allowed && o.mode !== 'none')
  if (usable.length === 1 && options.some((o) => o.mode === 'none')) {
    return { kind: 'toggle', mode: usable[0]!.mode }
  }
  return { kind: 'menu' }
}

/** Whether the target temperature can be set (Samsung Purify has none). */
export function tempAdjustable(entity: HaEntity): boolean {
  if (typeof entity.attributes.temperature !== 'number') return false
  return !(isSamsungWindFree(entity) && entity.state === 'fan_only')
}

/** Label key under `presets.*`; Samsung's Eco arrives in HA as `smart`. */
export function presetLabelKey(entity: HaEntity, mode: string): string {
  return mode === 'smart' && isSamsungWindFree(entity) ? 'eco' : mode
}
