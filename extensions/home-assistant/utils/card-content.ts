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
  /**
   * `split` = 2×1 wide: left column like 1×1, sparkline on the right.
   * `stack` = tall / square cards with spark under the text.
   */
  layout: 'stack' | 'split'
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

  const showSwitch = isSwitchLike(entity) && (mode === 'switch' || mode === 'both')
  const showReadings =
    mode === 'detail' || mode === 'both' || (!isSwitchLike(entity) && entity.domain === 'sensor')

  const { w, h } = parseSize(size)
  const wide = w >= 2 && h === 1
  const tall = h >= 2
  const showPrimaryReading = showReadings && primary != null
  // Wide 2×1: left is 1×1-like (primary only); graph uses the right half.
  // Tall/square: secondary metrics only when there is width AND height (2×2).
  const secondaryCap = w >= 2 && h >= 2 ? 2 : 0
  const secondary = secondaryCap > 0 ? rows.slice(1, 1 + secondaryCap) : []
  const showSecondaryReadings = showReadings && secondary.length > 0
  const showSparkline = showReadings && (tall || wide)
  const layout: 'stack' | 'split' = wide && showSparkline ? 'split' : 'stack'

  return {
    size,
    mode,
    showSwitch,
    showPrimaryReading,
    showSecondaryReadings,
    showSparkline,
    layout,
    primaryReading: showPrimaryReading ? primary : null,
    secondaryReadings: showSecondaryReadings ? secondary : [],
  }
}
