import type { HaEntity } from '../types.ts'
import { climateObjectId } from './related.ts'

/** HA integration that adds the SmartThings capabilities core HA leaves out. */
export const EXTRAS_INTEGRATION = 'smartthings_extras'

/** Extras that never belong in the card (huge raw-status dump). */
export const HIDDEN_EXTRAS = new Set(['smartthings_status'])

/** `select.bedroom_ac_vertical_airflow` on `climate.bedroom_ac` → `vertical_airflow`. */
export function extraKey(climate: HaEntity, extra: HaEntity): string {
  const prefix = `${climateObjectId(climate.entityId)}_`
  const id = climateObjectId(extra.entityId)
  return id.startsWith(prefix) ? id.slice(prefix.length) : id
}

export function extrasByKey(climate: HaEntity): Map<string, HaEntity> {
  const map = new Map<string, HaEntity>()
  for (const e of climate.extras ?? []) map.set(extraKey(climate, e), e)
  return map
}

function options(e: HaEntity | undefined): string[] {
  const raw = e?.attributes.options
  return Array.isArray(raw) ? raw.map(String) : []
}

function usable(state: string | undefined): string | null {
  return state == null || state === 'unknown' || state === 'unavailable' ? null : state
}

export interface AirflowAxis {
  fixed: boolean
  /** Current fixed position ("1"…); kept while swinging so fixing returns to it. */
  position: string | null
  positions: string[]
  modeEntityId: string
  positionEntityId: string | null
}

export interface AirflowModel {
  vertical: AirflowAxis
  horizontal: AirflowAxis
  swingRange: { entityId: string; value: string | null; options: string[] } | null
}

function axis(map: Map<string, HaEntity>, name: 'vertical' | 'horizontal'): AirflowAxis | null {
  const mode = map.get(`${name}_airflow`)
  if (!mode) return null
  const pos = map.get(`${name}_position`)
  return {
    fixed: mode.state === 'fixed',
    position: usable(pos?.state),
    positions: options(pos),
    modeEntityId: mode.entityId,
    positionEntityId: pos?.entityId ?? null,
  }
}

/** Vertical/horizontal swing-or-fixed with positions (samsungce.airConditionerAirFlowDirection). */
export function airflowModel(climate: HaEntity): AirflowModel | null {
  const map = extrasByKey(climate)
  const vertical = axis(map, 'vertical')
  const horizontal = axis(map, 'horizontal')
  if (!vertical || !horizontal) return null
  const range = map.get('horizontal_swing_range')
  return {
    vertical,
    horizontal,
    swingRange: range
      ? { entityId: range.entityId, value: usable(range.state), options: options(range) }
      : null,
  }
}

/** Pad/sweep side for `horizontal_swing_range` (all / left / right). */
export type HorizontalSwingSide = 'all' | 'left' | 'right'

export function horizontalSwingSide(value: string | null | undefined): HorizontalSwingSide {
  return value === 'left' || value === 'right' ? value : 'all'
}

/** Which pad columns light up while the horizontal axis is swinging. */
export function columnInHorizontalSwingRange(
  colIndex: number,
  colCount: number,
  side: HorizontalSwingSide
): boolean {
  if (side === 'all' || colCount <= 1) return true
  const mid = colCount / 2
  return side === 'left' ? colIndex < Math.ceil(mid) : colIndex >= Math.floor(mid)
}

/** CSS grid span (1-based lines) around the lit pad cells — circle if one, rect if many. */
export interface AirflowPadHull {
  colStart: number
  colEnd: number
  rowStart: number
  rowEnd: number
  single: boolean
}

export function airflowPadHull(
  rows: string[],
  cols: string[],
  vertical: AirflowAxis,
  horizontal: AirflowAxis,
  hSide: HorizontalSwingSide
): AirflowPadHull | null {
  const rowIdx = rows.flatMap((r, i) => (!vertical.fixed || r === vertical.position ? [i] : []))
  const colIdx = cols.flatMap((c, i) =>
    (
      horizontal.fixed
        ? c === horizontal.position
        : columnInHorizontalSwingRange(i, cols.length, hSide)
    )
      ? [i]
      : []
  )
  if (!rowIdx.length || !colIdx.length) return null
  const rowStart = Math.min(...rowIdx) + 1
  const rowEnd = Math.max(...rowIdx) + 2
  const colStart = Math.min(...colIdx) + 1
  const colEnd = Math.max(...colIdx) + 2
  return {
    rowStart,
    rowEnd,
    colStart,
    colEnd,
    single: rowIdx.length === 1 && colIdx.length === 1,
  }
}

export interface MenuOption {
  mode: string
  allowed: boolean
  active: boolean
}

/** AI Motion Wind modes; ones the current HVAC mode does not offer are not allowed. */
export function motionWindModel(
  climate: HaEntity
): { entityId: string; current: string | null; options: MenuOption[] } | null {
  const e = extrasByKey(climate).get('ai_motion_wind')
  if (!e) return null
  const raw = e.attributes.available_options
  const available = Array.isArray(raw) ? new Set(raw.map(String)) : null
  return {
    entityId: e.entityId,
    current: usable(e.state),
    options: options(e).map((mode) => ({
      mode,
      allowed: !available || available.has(mode) || mode === e.state,
      active: mode === e.state,
    })),
  }
}

/** Presets the device allows in its current mode (null: the device does not say). */
export function availablePresets(climate: HaEntity): string[] | null {
  const raw = extrasByKey(climate).get('available_presets')?.attributes.presets
  return Array.isArray(raw) ? raw.map(String) : null
}

export function outdoorTemperature(climate: HaEntity): { value: number; unit: string } | null {
  const e = extrasByKey(climate).get('outdoor_temperature')
  const value = Number(e?.state)
  if (!e || !Number.isFinite(value) || usable(e.state) === null) return null
  const unit = e.attributes.unit_of_measurement
  return { value, unit: typeof unit === 'string' ? unit : '°C' }
}

/** Filter needs washing/replacing: status, usage %, and the reset button (if any). */
export function filterAlert(
  climate: HaEntity
): { status: string; usage: number | null; resetEntityId: string | null } | null {
  const map = extrasByKey(climate)
  const status = map.get('filter_status')?.state
  if (status !== 'wash' && status !== 'replace') return null
  const usage = Number(map.get('filter_usage')?.state)
  return {
    status,
    usage: Number.isFinite(usage) ? usage : null,
    resetEntityId: map.get('filter_reset')?.entityId ?? null,
  }
}

/** "More" section: settings grouped by topic, in display order (missing keys skipped). */
const MORE_GROUPS: Array<{ id: string; keys: string[] }> = [
  {
    id: 'cleaning',
    keys: ['auto_dry', 'auto_clean_mode', 'unoccupied_clean', 'filter_reset'],
  },
  { id: 'sensing', keys: ['motion_detection', 'motion_wind_direction', 'absence_monitoring'] },
  {
    id: 'saving',
    keys: [
      'away_power_saving',
      'away_saver_mode',
      'away_operating_mode',
      'away_saver_level',
      'abnormal_load_detection',
      'abnormal_load_mode',
      'abnormal_load_saving_time',
    ],
  },
  {
    id: 'sleep',
    keys: ['display_night_mode', 'good_sleep_start', 'good_sleep_end', 'tropical_night_hours'],
  },
  {
    id: 'air',
    keys: [
      'periodic_sensing',
      'periodic_sensing_interval',
      'periodic_auto_mode',
      'periodic_auto_setting',
      'periodic_sensing_now',
      'welcome_cooling',
      'welcome_heating',
      'odor_notification',
    ],
  },
  { id: 'room', keys: ['room_size'] },
]

export interface MoreItem {
  key: string
  entity: HaEntity
}

export function moreGroups(climate: HaEntity): Array<{ id: string; items: MoreItem[] }> {
  const map = extrasByKey(climate)
  // When the filter alert shows its own Reset link, keep that as the only entry point.
  const hideReset = !!filterAlert(climate)?.resetEntityId
  return MORE_GROUPS.map((g) => ({
    id: g.id,
    items: g.keys.flatMap((key) => {
      if (hideReset && key === 'filter_reset') return []
      const entity = map.get(key)
      return entity ? [{ key, entity }] : []
    }),
  })).filter((g) => g.items.length > 0)
}

/** Next option of a select (wraps): Enter on a small select in "More" cycles it. */
export function nextSelectOption(entity: HaEntity): string | null {
  const opts = options(entity)
  if (opts.length === 0) return null
  const i = opts.indexOf(entity.state)
  return opts[(i + 1) % opts.length] ?? null
}
