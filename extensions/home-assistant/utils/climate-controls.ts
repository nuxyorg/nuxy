import type { HaEntity } from '../types.ts'
import { climateStringList } from './domains.ts'

export type ClimateControl =
  | { id: string; kind: 'cooler' }
  | { id: string; kind: 'warmer' }
  | { id: string; kind: 'power' }
  | { id: string; kind: 'hvac'; mode: string }
  | { id: string; kind: 'fan'; mode: string }
  | { id: string; kind: 'preset'; mode: string }

const FAN_LEVEL_ORDER = [
  'quiet',
  'low',
  '1',
  'medium',
  'med',
  'mid',
  'middle',
  '2',
  'high',
  '3',
  'turbo',
  'max',
  '4',
  '5',
]

/** Splits fan modes into ordered speed levels vs extras (auto, …). */
export function splitFanModes(modes: string[]): { levels: string[]; extras: string[] } {
  const levels: string[] = []
  const extras: string[] = []
  for (const mode of modes) {
    const key = mode.toLowerCase()
    if (key === 'auto' || key === 'none') {
      extras.push(mode)
      continue
    }
    if (FAN_LEVEL_ORDER.includes(key) || /^\d+$/.test(key)) {
      levels.push(mode)
      continue
    }
    extras.push(mode)
  }
  levels.sort((a, b) => {
    const ia = FAN_LEVEL_ORDER.indexOf(a.toLowerCase())
    const ib = FAN_LEVEL_ORDER.indexOf(b.toLowerCase())
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib)
  })
  // Keep auto first among extras when present.
  extras.sort((a, b) => {
    const score = (m: string) => (m.toLowerCase() === 'auto' ? 0 : 1)
    return score(a) - score(b)
  })
  return { levels, extras }
}

/**
 * Focus rows matching the climate card’s 2-column layout:
 *   top band  = left (−/+) then right (fan levels/extras + power)
 *   next rows = HVAC modes, then presets
 */
export function buildClimateControlRows(entity: HaEntity): ClimateControl[][] {
  const top: ClimateControl[] = [
    { id: 'cooler', kind: 'cooler' },
    { id: 'warmer', kind: 'warmer' },
  ]

  const fan = climateStringList(entity.attributes, 'fan_modes')
  if (fan.length) {
    const { levels, extras } = splitFanModes(fan)
    for (const mode of [...levels, ...extras]) {
      top.push({ id: `fan:${mode}`, kind: 'fan', mode })
    }
  }

  top.push({ id: 'power', kind: 'power' })

  const rows: ClimateControl[][] = [top]

  const hvac = climateStringList(entity.attributes, 'hvac_modes')
  if (hvac.length) {
    rows.push(hvac.map((mode) => ({ id: `hvac:${mode}`, kind: 'hvac' as const, mode })))
  }

  const preset = climateStringList(entity.attributes, 'preset_modes')
  if (preset.length) {
    rows.push(preset.map((mode) => ({ id: `preset:${mode}`, kind: 'preset' as const, mode })))
  }

  return rows
}

export function clampClimateFocus(
  rows: ClimateControl[][],
  row: number,
  col: number
): { row: number; col: number } {
  if (rows.length === 0) return { row: 0, col: 0 }
  const nextRow = Math.max(0, Math.min(rows.length - 1, row))
  const rowLen = rows[nextRow]?.length ?? 1
  const nextCol = Math.max(0, Math.min(rowLen - 1, col))
  return { row: nextRow, col: nextCol }
}

/** Map a column index from one row onto another by relative position. */
function mapColAcrossRows(fromLen: number, fromCol: number, toLen: number): number {
  if (toLen <= 1) return 0
  if (fromLen <= 1) return Math.min(fromCol, toLen - 1)
  const ratio = fromCol / (fromLen - 1)
  return Math.round(ratio * (toLen - 1))
}

export function moveClimateFocus(
  rows: ClimateControl[][],
  row: number,
  col: number,
  dir: 'up' | 'down' | 'left' | 'right'
): { row: number; col: number } {
  if (rows.length === 0) return { row: 0, col: 0 }
  let nextRow = row
  let nextCol = col

  if (dir === 'left') {
    if (col > 0) nextCol = col - 1
  } else if (dir === 'right') {
    const len = rows[row]?.length ?? 0
    if (col + 1 < len) nextCol = col + 1
  } else if (dir === 'up') {
    if (row > 0) {
      nextRow = row - 1
      nextCol = mapColAcrossRows(rows[row]?.length ?? 1, col, rows[nextRow]?.length ?? 1)
    }
  } else if (dir === 'down') {
    if (row + 1 < rows.length) {
      nextRow = row + 1
      nextCol = mapColAcrossRows(rows[row]?.length ?? 1, col, rows[nextRow]?.length ?? 1)
    }
  }

  return clampClimateFocus(rows, nextRow, nextCol)
}

export function climateControlAt(
  rows: ClimateControl[][],
  row: number,
  col: number
): ClimateControl | null {
  return rows[row]?.[col] ?? null
}
