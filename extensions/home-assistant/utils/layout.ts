import type { HaEntity, HaLayoutItem, HaLayoutV1 } from '../types.ts'

export type { HaLayoutItem, HaLayoutV1 }

export interface Footprint {
  w: number
  h: number
}

export type LayoutDir = 'up' | 'down' | 'left' | 'right'

export const EMPTY_LAYOUT: HaLayoutV1 = { version: 1, items: {} }

/** Climate always reserves the on-state footprint so off never reflows neighbors. */
export function footprint(entity: Pick<HaEntity, 'domain'>): Footprint {
  return entity.domain === 'climate' ? { w: 3, h: 3 } : { w: 1, h: 1 }
}

function isPositiveInt(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= 1
}

/** Coerce storage / IPC payloads into a valid v1 layout. */
export function normalizeLayout(raw: unknown): HaLayoutV1 {
  if (!raw || typeof raw !== 'object') return EMPTY_LAYOUT
  const obj = raw as Record<string, unknown>
  if (obj.version !== 1 || !obj.items || typeof obj.items !== 'object') return EMPTY_LAYOUT
  const items: Record<string, HaLayoutItem> = {}
  for (const [id, value] of Object.entries(obj.items as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue
    const v = value as Record<string, unknown>
    if (!isPositiveInt(v.col) || !isPositiveInt(v.row)) continue
    const item: HaLayoutItem = { col: v.col, row: v.row }
    if (v.hidden === true) item.hidden = true
    items[id] = item
  }
  return { version: 1, items }
}

interface Rect {
  id: string
  col: number
  row: number
  w: number
  h: number
}

function rectsOverlap(a: Rect, b: Rect): boolean {
  return !(
    a.col + a.w <= b.col ||
    b.col + b.w <= a.col ||
    a.row + a.h <= b.row ||
    b.row + b.h <= a.row
  )
}

function toRect(id: string, item: HaLayoutItem, size: Footprint): Rect {
  return { id, col: item.col, row: item.row, w: size.w, h: size.h }
}

function occupied(layout: HaLayoutV1, sizes: Map<string, Footprint>, exceptId?: string): Rect[] {
  const out: Rect[] = []
  for (const [id, item] of Object.entries(layout.items)) {
    if (id === exceptId) continue
    const size = sizes.get(id)
    if (!size) continue
    out.push(toRect(id, item, size))
  }
  return out
}

function fits(col: number, row: number, size: Footprint, cols: number): boolean {
  return col >= 1 && row >= 1 && col + size.w - 1 <= cols
}

function firstFreeCell(
  cols: number,
  size: Footprint,
  blocked: Rect[]
): { col: number; row: number } {
  for (let row = 1; row < 10_000; row++) {
    for (let col = 1; col <= cols - size.w + 1; col++) {
      const candidate: Rect = { id: '', col, row, w: size.w, h: size.h }
      if (!blocked.some((r) => rectsOverlap(candidate, r))) return { col, row }
    }
  }
  return { col: 1, row: 1 }
}

/**
 * Place entities missing from `existing` into free cells. Climates are packed
 * first so tiles fill the side columns. Existing anchors (and hidden flags) stay.
 */
export function packDefaults(entities: HaEntity[], cols: number, existing: HaLayoutV1): HaLayoutV1 {
  const gridCols = Math.max(1, cols)
  const sizes = new Map(entities.map((e) => [e.entityId, footprint(e)]))
  const items: Record<string, HaLayoutItem> = {}

  // Keep known placements that still exist.
  for (const e of entities) {
    const prev = existing.items[e.entityId]
    if (prev) items[e.entityId] = { ...prev }
  }

  let layout: HaLayoutV1 = { version: 1, items }
  const ordered = [
    ...entities.filter((e) => e.domain === 'climate'),
    ...entities.filter((e) => e.domain !== 'climate'),
  ]

  for (const e of ordered) {
    if (layout.items[e.entityId]) continue
    const size = sizes.get(e.entityId)!
    const blocked = occupied(layout, sizes)
    const spot = firstFreeCell(gridCols, size, blocked)
    layout = {
      version: 1,
      items: { ...layout.items, [e.entityId]: { col: spot.col, row: spot.row } },
    }
  }

  return layout
}

/** Drop layout entries for entities that no longer exist. */
export function pruneLayout(layout: HaLayoutV1, entityIds: Iterable<string>): HaLayoutV1 {
  const keep = new Set(entityIds)
  const items: Record<string, HaLayoutItem> = {}
  for (const [id, item] of Object.entries(layout.items)) {
    if (keep.has(id)) items[id] = item
  }
  return { version: 1, items }
}

export function isHidden(layout: HaLayoutV1, entityId: string): boolean {
  return layout.items[entityId]?.hidden === true
}

export function setHidden(layout: HaLayoutV1, entityId: string, hidden: boolean): HaLayoutV1 {
  const prev = layout.items[entityId]
  if (!prev) return layout
  if (!!prev.hidden === hidden) return layout
  const next: HaLayoutItem = { col: prev.col, row: prev.row }
  if (hidden) next.hidden = true
  return { version: 1, items: { ...layout.items, [entityId]: next } }
}

export function visibleEntities(
  entities: HaEntity[],
  layout: HaLayoutV1,
  opts: { editMode: boolean }
): HaEntity[] {
  if (opts.editMode) return entities
  return entities.filter((e) => !isHidden(layout, e.entityId))
}

/** Sort entities by row then col for stable DOM order (tab / paint). */
export function sortByLayout(entities: HaEntity[], layout: HaLayoutV1): HaEntity[] {
  return [...entities].sort((a, b) => {
    const ia = layout.items[a.entityId]
    const ib = layout.items[b.entityId]
    if (!ia && !ib) return 0
    if (!ia) return 1
    if (!ib) return -1
    return ia.row - ib.row || ia.col - ib.col
  })
}

export function gridStyle(
  item: HaLayoutItem,
  size: Footprint
): { gridColumn: string; gridRow: string } {
  return {
    gridColumn: `${item.col} / span ${size.w}`,
    gridRow: `${item.row} / span ${size.h}`,
  }
}

/** Max row occupied by any item (1 when empty). */
export function layoutMaxRow(layout: HaLayoutV1, sizes: Map<string, Footprint>): number {
  let max = 1
  for (const [id, item] of Object.entries(layout.items)) {
    const size = sizes.get(id) ?? { w: 1, h: 1 }
    max = Math.max(max, item.row + size.h - 1)
  }
  return max
}

export interface EditGridSlot {
  col: number
  row: number
  /** Free landing cell (dashed); occupied cells still render for stable DOM. */
  empty: boolean
}

/**
 * Full edit grid (all columns × content rows + `padRows`). Every cell is a
 * slot so Lit keeps a stable node list while Shift-moving; only `empty` ones
 * show the dashed placeholder.
 */
export function editGridSlots(
  layout: HaLayoutV1,
  sizes: Map<string, Footprint>,
  cols: number,
  padRows = 2
): EditGridSlot[] {
  const gridCols = Math.max(1, cols)
  const rows = layoutMaxRow(layout, sizes) + Math.max(0, padRows)
  const blocked = occupied(layout, sizes)
  const slots: EditGridSlot[] = []
  for (let row = 1; row <= rows; row++) {
    for (let col = 1; col <= gridCols; col++) {
      const cell: Rect = { id: '', col, row, w: 1, h: 1 }
      const empty = !blocked.some((r) => rectsOverlap(cell, r))
      slots.push({ col, row, empty })
    }
  }
  return slots
}

function layoutHasOverlap(layout: HaLayoutV1, sizes: Map<string, Footprint>): boolean {
  const rects = occupied(layout, sizes)
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      if (rectsOverlap(rects[i]!, rects[j]!)) return true
    }
  }
  return false
}

function cellKey(col: number, row: number): string {
  return `${col},${row}`
}

/** 1×1 cells covered by a rect. */
function cellsOf(r: Rect): { col: number; row: number }[] {
  const out: { col: number; row: number }[] = []
  for (let row = r.row; row < r.row + r.h; row++) {
    for (let col = r.col; col < r.col + r.w; col++) out.push({ col, row })
  }
  return out
}

/**
 * Slide one entity one cell toward `dir` (iOS home-screen style): anything in
 * the way moves into the hole the mover left — no push further along.
 * Returns the same reference when the slide is impossible.
 */
export function moveItem(
  layout: HaLayoutV1,
  id: string,
  dir: LayoutDir,
  cols: number,
  sizes: Map<string, Footprint>
): HaLayoutV1 {
  const item = layout.items[id]
  const size = sizes.get(id)
  if (!item || !size) return layout

  const dCol = dir === 'left' ? -1 : dir === 'right' ? 1 : 0
  const dRow = dir === 'up' ? -1 : dir === 'down' ? 1 : 0
  const col = item.col + dCol
  const row = item.row + dRow
  const maxRowStart = layoutMaxRow(layout, sizes) + 2
  if (col < 1 || row < 1) return layout
  if (dRow > 0 && row > maxRowStart) return layout
  if (!fits(col, row, size, cols)) return layout

  const oldRect = toRect(id, item, size)
  const newRect = toRect(id, { col, row }, size)
  const displaced = occupied(layout, sizes, id).filter((r) => rectsOverlap(newRect, r))

  // Hole left behind: old footprint minus the new one.
  const newCellSet = new Set(cellsOf(newRect).map((c) => cellKey(c.col, c.row)))
  const hole = cellsOf(oldRect).filter((c) => !newCellSet.has(cellKey(c.col, c.row)))

  const nextItems: Record<string, HaLayoutItem> = { ...layout.items }
  nextItems[id] = { ...item, col, row }

  // Pack displaced cards into the hole, largest first, keeping relative order.
  const ordered = [...displaced].sort(
    (a, b) => b.w * b.h - a.w * a.h || a.row - b.row || a.col - b.col
  )
  const usedHole = new Set<string>()

  for (const d of ordered) {
    const dItem = layout.items[d.id]!
    const dSize = sizes.get(d.id)!
    let placed: { col: number; row: number } | null = null

    // Prefer a hole anchor that keeps the same offset within the strip when possible.
    for (const start of hole) {
      if (!fits(start.col, start.row, dSize, cols)) continue
      const candidate = toRect(d.id, start, dSize)
      const candCells = cellsOf(candidate)
      if (!candCells.every((c) => hole.some((h) => h.col === c.col && h.row === c.row))) continue
      if (candCells.some((c) => usedHole.has(cellKey(c.col, c.row)))) continue
      placed = start
      break
    }

    if (!placed) return layout
    for (const c of cellsOf(toRect(d.id, placed, dSize))) usedHole.add(cellKey(c.col, c.row))
    nextItems[d.id] = { ...dItem, col: placed.col, row: placed.row }
  }

  const result: HaLayoutV1 = { version: 1, items: nextItems }
  if (layoutHasOverlap(result, sizes)) return layout
  return result
}
