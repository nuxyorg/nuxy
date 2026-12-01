import type { HaEntity } from '../types.ts'
import { climateStringList } from './domains.ts'
import { acModes, presetOptions } from './samsung-ac.ts'
import { airflowModel, moreGroups, motionWindModel } from './ac-extras.ts'

export type ClimateControl =
  /** Target temperature (the gauge): Enter starts editing with the arrow keys. */
  | { id: string; kind: 'temp' }
  | { id: string; kind: 'power' }
  /** A same-device switch shown as a header toolbar icon (display light, sound, …). */
  | { id: string; kind: 'linked'; entityId: string }
  | { id: string; kind: 'fan'; mode: string }
  /** Air-flow button next to the fan: opens the popover and starts aiming. */
  | { id: string; kind: 'air' }
  | { id: string; kind: 'hvac'; mode: string }
  /** A preset card (only presets the current mode allows); Enter on the active one → none. */
  | { id: string; kind: 'preset'; mode: string }
  /** AI Motion Wind button next to air-flow: opens the mode popover. */
  | { id: string; kind: 'windMenu' }
  /** Problem badge (`!`): opens the shared problems popover. */
  | { id: string; kind: 'problemsMenu' }
  /** Shows/hides the "More settings" list. */
  | { id: string; kind: 'moreToggle' }
  /** A SmartThings Extras entity (More list, filter reset). */
  | { id: string; kind: 'extra'; entityId: string; key: string }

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
 * Same-device switches that belong in the AC header toolbar.
 * SmartThings dumps dozens of sibling switches onto one climate; only the
 * recognizable ones (display, beep, sleep, purify) get an icon — the rest
 * stay off the card so the header does not flood.
 *
 * Patterns must stay tight: a bare `ion` matched "condition"/"option" and
 * flooded the header with sparkle icons; bare `light` pulled every lamp sibling.
 */
export function linkedToolbarRank(entity: HaEntity): number {
  const id = entity.entityId.toLowerCase()
  const name = entity.name.toLowerCase()
  const hay = `${id} ${name}`
  if (
    /(?:^|[_\s.])(display|panel_light|led|indicator)(?:$|[_\s.])/.test(hay) ||
    /_display(?:$|_)/.test(id) ||
    (entity.domain === 'light' && /panel|display|led/.test(hay))
  ) {
    return 0
  }
  if (/(?:^|[_\s.])(beep|mute|buzzer|sound)(?:$|[_\s.])/.test(hay)) return 1
  if (/(?:^|[_\s.])(disturb|sleep|night_mode|good_sleep|night)(?:$|[_\s.])/.test(hay)) return 2
  if (/(?:^|[_\s.])(purify|purifier|spi|ionizer|plasmaiq|plasma)(?:$|[_\s.])/.test(hay)) return 3
  return -1
}

/**
 * Prefer display → beep → sleep → purify; at most one switch per category so
 * duplicate SmartThings siblings cannot flood the header.
 */
export function linkedForToolbar(linked: HaEntity[] | undefined): HaEntity[] {
  const ranked = (linked ?? [])
    .map((e) => ({ e, rank: linkedToolbarRank(e) }))
    .filter((x) => x.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.e.name.localeCompare(b.e.name))
  const seen = new Set<number>()
  const out: HaEntity[] = []
  for (const { e, rank } of ranked) {
    if (seen.has(rank)) continue
    seen.add(rank)
    out.push(e)
  }
  return out
}

/**
 * Focus rows in the card's reading order (fallback model when the view has not supplied
 * on-screen boxes; spatial navigation uses the same ids):
 *   header  = problem badge while off (popover), same-device switch icons, power
 *   left    = temperature, problem badge while on (gauge gap, popover), fan levels/extras
 *             + air-flow and AI wind buttons (popovers)
 *   right   = mode cards, preset cards (only usable options)
 *   bottom  = More settings toggle (opens a drill-in section)
 * While off the card collapses to the header (and the bottom rows).
 */
export function buildClimateControlRows(entity: HaEntity): ClimateControl[][] {
  const hasProblems = (entity.problems?.length ?? 0) > 0
  const header: ClimateControl[] = [
    // Off (small card): the problem badge sits in the header.
    ...(entity.state === 'off' && hasProblems
      ? [{ id: 'problems', kind: 'problemsMenu' as const }]
      : []),
    ...linkedForToolbar(entity.linked).map((l) => ({
      id: `linked:${l.entityId}`,
      kind: 'linked' as const,
      entityId: l.entityId,
    })),
    { id: 'power', kind: 'power' },
  ]
  const rows: ClimateControl[][] = [header]

  if (entity.state !== 'off') {
    rows.push([{ id: 'temp', kind: 'temp' }])
    // On: the problem badge sits in the gauge's bottom gap.
    if (hasProblems) rows.push([{ id: 'problems', kind: 'problemsMenu' }])

    const fanRow: ClimateControl[] = []
    const fan = climateStringList(entity.attributes, 'fan_modes')
    if (fan.length) {
      const { levels, extras } = splitFanModes(fan)
      for (const mode of [...levels, ...extras])
        fanRow.push({ id: `fan:${mode}`, kind: 'fan', mode })
    }
    if (airflowModel(entity)) fanRow.push({ id: 'air', kind: 'air' })
    if (usableWinds(entity).length) fanRow.push({ id: 'wind', kind: 'windMenu' })
    if (fanRow.length) rows.push(fanRow)

    const modes = acModes(entity)
    if (modes.length) {
      rows.push(modes.map(({ mode }) => ({ id: `hvac:${mode}`, kind: 'hvac' as const, mode })))
    }

    const presets = usablePresets(entity)
    if (presets.length) {
      rows.push(presets.map((mode) => ({ id: `preset:${mode}`, kind: 'preset' as const, mode })))
    }
  }

  // More settings is a drill-in section (spec 05); only the toggle stays on the card.
  if (moreGroups(entity).length) {
    rows.push([{ id: 'more', kind: 'moreToggle' }])
  }

  return rows
}

/** Preset cards: what the current mode allows ("none" = no card active). */
export function usablePresets(entity: HaEntity): string[] {
  return presetOptions(entity)
    .filter((o) => o.allowed && o.mode !== 'none')
    .map((o) => o.mode)
}

/** AI Motion Wind cards: modes available right now ("off" = no card active). */
export function usableWinds(entity: HaEntity): string[] {
  return (motionWindModel(entity)?.options ?? [])
    .filter((o) => o.allowed && o.mode !== 'off')
    .map((o) => o.mode)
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
