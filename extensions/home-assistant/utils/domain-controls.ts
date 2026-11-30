import type { HaEntity, HaServiceCall } from '../types.ts'

export const ADJUST_SEND_DELAY_MS = 400

export interface LightCapabilities {
  onoff: boolean
  brightness: boolean
  colorTemp: boolean
  color: boolean
}

const COLOR_MODES = new Set(['hs', 'rgb', 'rgbw', 'rgbww', 'xy'])

export function lightCapabilities(entity: HaEntity): LightCapabilities {
  const modes = Array.isArray(entity.attributes.supported_color_modes)
    ? entity.attributes.supported_color_modes.map(String)
    : []
  const brightness =
    modes.includes('brightness') ||
    modes.includes('color_temp') ||
    modes.some((m) => COLOR_MODES.has(m)) ||
    typeof entity.attributes.brightness === 'number'
  const colorTemp =
    modes.includes('color_temp') || typeof entity.attributes.color_temp_kelvin === 'number'
  const color = modes.some((m) => COLOR_MODES.has(m))
  return {
    onoff: true,
    brightness,
    colorTemp,
    color,
  }
}

export function brightnessPct(entity: HaEntity): number {
  const raw = entity.attributes.brightness
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return clampPct(Math.round((raw / 255) * 100))
  }
  const pct = entity.attributes.brightness_pct
  if (typeof pct === 'number' && Number.isFinite(pct)) return clampPct(Math.round(pct))
  return entity.state === 'on' ? 100 : 0
}

export function clampPct(n: number): number {
  if (!Number.isFinite(n)) return 0
  return Math.max(0, Math.min(100, Math.round(n)))
}

export function nextBrightness(current: number, delta: number): number {
  return clampPct(current + delta)
}

export function planLightBrightness(entity: HaEntity, pct: number): HaServiceCall {
  return {
    domain: 'light',
    service: 'turn_on',
    data: { entity_id: entity.entityId, brightness_pct: clampPct(pct) },
  }
}

export function colorTempKelvin(entity: HaEntity): number {
  const v = entity.attributes.color_temp_kelvin
  if (typeof v === 'number' && Number.isFinite(v)) return Math.round(v)
  return 3000
}

export function nextColorTempKelvin(entity: HaEntity, direction: 1 | -1, step = 100): number {
  const min =
    typeof entity.attributes.min_color_temp_kelvin === 'number'
      ? entity.attributes.min_color_temp_kelvin
      : 2000
  const max =
    typeof entity.attributes.max_color_temp_kelvin === 'number'
      ? entity.attributes.max_color_temp_kelvin
      : 6500
  const next = colorTempKelvin(entity) + direction * step
  return Math.max(min, Math.min(max, next))
}

export function planLightColorTemp(entity: HaEntity, kelvin: number): HaServiceCall {
  return {
    domain: 'light',
    service: 'turn_on',
    data: { entity_id: entity.entityId, color_temp_kelvin: Math.round(kelvin) },
  }
}

export interface ColorPreset {
  id: string
  labelKey: string
  hs: [number, number]
}

/** Keyboard-friendly swatches (no free hue wheel). */
export const COLOR_PRESETS: ColorPreset[] = [
  { id: 'red', labelKey: 'color.red', hs: [0, 100] },
  { id: 'orange', labelKey: 'color.orange', hs: [30, 100] },
  { id: 'yellow', labelKey: 'color.yellow', hs: [60, 100] },
  { id: 'green', labelKey: 'color.green', hs: [120, 80] },
  { id: 'cyan', labelKey: 'color.cyan', hs: [180, 80] },
  { id: 'blue', labelKey: 'color.blue', hs: [240, 100] },
  { id: 'purple', labelKey: 'color.purple', hs: [280, 80] },
  { id: 'pink', labelKey: 'color.pink', hs: [330, 70] },
  { id: 'white', labelKey: 'color.white', hs: [0, 0] },
]

export function planLightColor(entity: HaEntity, preset: ColorPreset): HaServiceCall {
  return {
    domain: 'light',
    service: 'turn_on',
    data: { entity_id: entity.entityId, hs_color: preset.hs },
  }
}

export function lightGroupMembers(entity: HaEntity): string[] {
  const raw = entity.attributes.entity_id
  if (!Array.isArray(raw)) return []
  return raw.filter((v): v is string => typeof v === 'string' && v.includes('.'))
}

export function coverPosition(entity: HaEntity): number {
  const v = entity.attributes.current_position
  return typeof v === 'number' && Number.isFinite(v)
    ? clampPct(v)
    : entity.state === 'open'
      ? 100
      : 0
}

export function coverTilt(entity: HaEntity): number {
  const v = entity.attributes.current_tilt_position
  return typeof v === 'number' && Number.isFinite(v) ? clampPct(v) : 0
}

/** HA cover SUPPORT_SET_TILT_POSITION bit is 128 (among others); treat any high bits as tilt. */
export function coverSupportsTilt(entity: HaEntity): boolean {
  if (typeof entity.attributes.current_tilt_position === 'number') return true
  const feat = entity.attributes.supported_features
  return typeof feat === 'number' && (feat & 128) !== 0
}

export function nextCoverPosition(current: number, delta: number): number {
  return clampPct(current + delta)
}

export function nextCoverTilt(current: number, delta: number): number {
  return clampPct(current + delta)
}

export function planCoverPosition(entity: HaEntity, position: number): HaServiceCall {
  return {
    domain: 'cover',
    service: 'set_cover_position',
    data: { entity_id: entity.entityId, position: clampPct(position) },
  }
}

export function planCoverTilt(entity: HaEntity, tilt: number): HaServiceCall {
  return {
    domain: 'cover',
    service: 'set_cover_tilt_position',
    data: { entity_id: entity.entityId, tilt_position: clampPct(tilt) },
  }
}

export function planSceneOrScript(entity: HaEntity): HaServiceCall {
  if (entity.domain === 'script' && entity.state === 'on') {
    return { domain: 'script', service: 'turn_off', data: { entity_id: entity.entityId } }
  }
  return {
    domain: entity.domain,
    service: 'turn_on',
    data: { entity_id: entity.entityId },
  }
}

export type ScriptField =
  | { key: string; name: string; kind: 'number'; min?: number; max?: number }
  | { key: string; name: string; kind: 'select'; options: string[] }
  | { key: string; name: string; kind: 'text' }

export function scriptFields(entity: HaEntity): ScriptField[] {
  const raw = entity.attributes.fields
  if (!raw || typeof raw !== 'object') return []
  const out: ScriptField[] = []
  for (const [key, def] of Object.entries(raw as Record<string, unknown>)) {
    if (!def || typeof def !== 'object') continue
    const d = def as Record<string, unknown>
    const name = typeof d.name === 'string' && d.name.trim() ? d.name : key
    const selector = d.selector
    if (selector && typeof selector === 'object') {
      const sel = selector as Record<string, unknown>
      if (sel.number && typeof sel.number === 'object') {
        const n = sel.number as Record<string, unknown>
        out.push({
          key,
          name,
          kind: 'number',
          min: typeof n.min === 'number' ? n.min : undefined,
          max: typeof n.max === 'number' ? n.max : undefined,
        })
        continue
      }
      if (sel.select && typeof sel.select === 'object') {
        const s = sel.select as Record<string, unknown>
        const options = Array.isArray(s.options) ? s.options.map(String) : []
        out.push({ key, name, kind: 'select', options })
        continue
      }
      if (sel.text) {
        out.push({ key, name, kind: 'text' })
        continue
      }
    }
    out.push({ key, name, kind: 'text' })
  }
  return out
}
