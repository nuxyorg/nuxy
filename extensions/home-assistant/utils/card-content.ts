import type { HaCardMode, HaCardSize, HaEntity, HaLayoutItem } from '../types.ts'
import { relatedDetailRows } from './related.ts'
import { defaultMode, defaultSize, parseSize } from './layout.ts'

export interface CardContentPlan {
  size: HaCardSize
  mode: HaCardMode
  showSwitch: boolean
  showPrimaryReading: boolean
  showSecondaryReadings: boolean
  showSparkline: boolean
  primaryReading: { name: string; display: string } | null
  secondaryReadings: Array<{ name: string; display: string }>
}

function isSwitchLike(entity: HaEntity): boolean {
  return ['light', 'switch', 'fan', 'input_boolean'].includes(entity.domain)
}

function hasMetrics(entity: HaEntity): boolean {
  return (entity.related?.length ?? 0) > 0 || entity.domain === 'sensor'
}

/** Pure: which fields a tile should render for the given size × mode × entity. */
export function planCardContent(entity: HaEntity, item?: HaLayoutItem | null): CardContentPlan {
  const size = item?.size ?? defaultSize(entity)
  const mode =
    item?.mode ??
    defaultMode(entity) ??
    (isSwitchLike(entity) && hasMetrics(entity)
      ? 'both'
      : isSwitchLike(entity)
        ? 'switch'
        : 'detail')
  const rows = relatedDetailRows(entity)
  const primary =
    rows[0] ??
    (entity.domain === 'sensor'
      ? {
          name: entity.name,
          display: entity.unit ? `${entity.state} ${entity.unit}` : entity.state,
        }
      : null)
  const secondary = rows.slice(1, 3)

  const showSwitch = isSwitchLike(entity) && (mode === 'switch' || mode === 'both')
  const showReadings =
    mode === 'detail' || mode === 'both' || (!isSwitchLike(entity) && entity.domain === 'sensor')

  const { w, h } = parseSize(size)
  const showPrimaryReading = showReadings && primary != null
  const showSecondaryReadings = showReadings && secondary.length > 0 && (w >= 2 || h >= 2)
  const showSparkline = showReadings && h >= 2

  return {
    size,
    mode,
    showSwitch,
    showPrimaryReading,
    showSecondaryReadings,
    showSparkline,
    primaryReading: showPrimaryReading ? primary : null,
    secondaryReadings: showSecondaryReadings ? secondary : [],
  }
}
