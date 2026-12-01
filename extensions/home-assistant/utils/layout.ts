import type { HaCardMode, HaCardSize, HaEntity, HaLayout, HaLayoutItem } from '../types.ts'

export type { HaLayoutItem, HaLayout }

export interface Footprint {
  w: number
  h: number
}

export type LayoutDir = 'up' | 'down' | 'left' | 'right'

export const EMPTY_LAYOUT: HaLayout = { version: 2, items: {} }

/**
 * Count CSS grid columns from `getComputedStyle().gridTemplateColumns`.
 * `minmax(0px, 1fr)` contains a space — naive `split(' ')` doubles the count
 * (5 → 10 → 20 as implicit tracks appear) and breaks move/add fit checks.
 */
export function countGridColumns(gridTemplateColumns: string): number {
  const s = gridTemplateColumns.trim()
  if (!s || s === 'none') return 1
  const tracks = s.match(/minmax\([^)]+\)|\[[^\]]*\]|[^\s]+/g)
  return Math.max(1, tracks?.length ?? 1)
}

function layoutOf(
  items: Record<string, HaLayoutItem>,
  skipped?: readonly string[] | null
): HaLayout {
  const clean = skipped?.filter((id) => !(id in items))
  return clean && clean.length > 0
    ? { version: 2, items, skipped: [...clean] }
    : { version: 2, items }
}

const SIZES: HaCardSize[] = ['1x1', '1x2', '2x1', '2x2', '3x3']
const MODES: HaCardMode[] = ['switch', 'detail', 'both']

export function parseSize(size: HaCardSize | undefined): Footprint {
  switch (size) {
    case '1x2':
      return { w: 1, h: 2 }
    case '2x1':
      return { w: 2, h: 1 }
    case '2x2':
      return { w: 2, h: 2 }
    case '3x3':
      return { w: 3, h: 3 }
    default:
      return { w: 1, h: 1 }
  }
}

export function defaultSize(entity: Pick<HaEntity, 'domain' | 'related'>): HaCardSize {
  if (entity.domain === 'climate') return '3x3'
  if (entity.domain === 'media_player') return '2x1'
  if (entity.domain === 'sensor') return '1x1'
  if ((entity.related?.length ?? 0) > 0) return '2x1'
  return '1x1'
}

export function defaultMode(entity: Pick<HaEntity, 'domain' | 'related'>): HaCardMode {
  if (entity.domain === 'sensor' || entity.domain === 'binary_sensor') return 'detail'
  if (
    ['light', 'switch', 'fan', 'input_boolean'].includes(entity.domain) &&
    (entity.related?.length ?? 0) > 0
  ) {
    return 'both'
  }
  return 'switch'
}

/** Prefer layout item size; climate 3×3 default; plugs with metrics default 2×1. */
export function footprint(
  entity: Pick<HaEntity, 'domain' | 'related'>,
  item?: HaLayoutItem | null
): Footprint {
  return parseSize(item?.size ?? defaultSize(entity))
}

function isPositiveInt(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= 1
}

function parseCardSize(raw: unknown): HaCardSize | undefined {
  return typeof raw === 'string' && (SIZES as string[]).includes(raw)
    ? (raw as HaCardSize)
    : undefined
}

function parseCardMode(raw: unknown): HaCardMode | undefined {
  return typeof raw === 'string' && (MODES as string[]).includes(raw)
    ? (raw as HaCardMode)
    : undefined
}

/** Coerce storage / IPC payloads into a valid v2 layout (migrates v1). */
export function normalizeLayout(raw: unknown): HaLayout {
  if (!raw || typeof raw !== 'object') return EMPTY_LAYOUT
  const obj = raw as Record<string, unknown>
  if ((obj.version !== 1 && obj.version !== 2) || !obj.items || typeof obj.items !== 'object') {
    return EMPTY_LAYOUT
  }
  const items: Record<string, HaLayoutItem> = {}
  const skipped: string[] = []
  if (Array.isArray(obj.skipped)) {
    for (const id of obj.skipped) {
      if (typeof id === 'string' && id) skipped.push(id)
    }
  }
  for (const [id, value] of Object.entries(obj.items as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue
    const v = value as Record<string, unknown>
    if (!isPositiveInt(v.col) || !isPositiveInt(v.row)) continue
    // Spec 07: hidden cards leave the board (become available in the add picker).
    if (v.hidden === true) {
      skipped.push(id)
      continue
    }
    const item: HaLayoutItem = { col: v.col, row: v.row }
    const size = parseCardSize(v.size)
    if (size) item.size = size
    const mode = parseCardMode(v.mode)
    if (mode) item.mode = mode
    items[id] = item
  }
  return layoutOf(items, skipped)
}

export function sizeCycleOrder(domain: string): HaCardSize[] {
  if (domain === 'climate') return ['3x3', '2x2', '2x1', '1x1']
  if (domain === 'media_player') return ['2x1', '1x1', '2x2']
  return ['1x1', '2x1', '1x2']
}

export function cycleSize(current: HaCardSize | undefined, domain: string): HaCardSize {
  const order = sizeCycleOrder(domain)
  const i = order.indexOf(current ?? order[0]!)
  return order[(i + 1) % order.length]!
}

export interface CycleSizeResult {
  layout: HaLayout
  /** Candidates tried before the applied size (or all tried when nothing fit). */
  skipped: HaCardSize[]
  /** Size applied; `null` when every other size in the cycle failed. */
  size: HaCardSize | null
}

export function cycleMode(current: HaCardMode | undefined): HaCardMode {
  const order: HaCardMode[] = ['switch', 'both', 'detail']
  const i = order.indexOf(current ?? 'switch')
  return order[(i + 1) % order.length]!
}

/**
 * Change size at the current position. Growing into neighbours pushes them into
 * free cells (iOS-style); returns the same reference when the new footprint
 * leaves the grid or nothing can be displaced (caller should shake/toast).
 */
export function resizeItem(
  layout: HaLayout,
  id: string,
  size: HaCardSize,
  cols: number,
  sizes: Map<string, Footprint>
): HaLayout {
  const item = layout.items[id]
  if (!item) return layout
  if (item.size === size) return layout
  const nextSize = parseSize(size)
  if (!fits(item.col, item.row, nextSize, cols)) return layout
  const nextSizes = new Map(sizes)
  nextSizes.set(id, nextSize)
  const nextItems = { ...layout.items, [id]: { ...item, size } }
  const tentative = layoutOf(nextItems, layout.skipped)
  if (!layoutHasOverlap(tentative, nextSizes)) return tentative
  return pushAsideForResize(tentative, nextSizes, id, cols) ?? layout
}

/**
 * Relocate cards that overlap the resized id into the first free cells
 * (reading order), keeping the resized card anchored.
 */
function pushAsideForResize(
  layout: HaLayout,
  sizes: Map<string, Footprint>,
  resizedId: string,
  cols: number
): HaLayout | null {
  const resizedItem = layout.items[resizedId]
  const resizedSize = sizes.get(resizedId)
  if (!resizedItem || !resizedSize) return null
  const resizedRect = toRect(resizedId, resizedItem, resizedSize)
  const blockers = occupied(layout, sizes, resizedId)
    .filter((r) => rectsOverlap(resizedRect, r))
    .sort((a, b) => a.row - b.row || a.col - b.col)

  const nextItems: Record<string, HaLayoutItem> = { ...layout.items }
  const blocked: Rect[] = [resizedRect]
  for (const r of occupied(layout, sizes, resizedId)) {
    if (blockers.some((b) => b.id === r.id)) continue
    blocked.push(r)
  }

  for (const b of blockers) {
    const bItem = layout.items[b.id]
    const bSize = sizes.get(b.id)
    if (!bItem || !bSize) return null
    // Prefer a cell just past the resized footprint along the growth axis,
    // then fall back to the first free cell anywhere.
    const preferred = preferredPushCell(resizedRect, b, cols)
    let spot: { col: number; row: number } | null = null
    if (preferred && fits(preferred.col, preferred.row, bSize, cols)) {
      const candidate = toRect(b.id, preferred, bSize)
      if (!blocked.some((r) => rectsOverlap(candidate, r))) spot = preferred
    }
    if (!spot) spot = firstFreeCell(cols, bSize, blocked)
    const placed = toRect(b.id, spot, bSize)
    if (blocked.some((r) => rectsOverlap(placed, r))) return null
    nextItems[b.id] = { ...bItem, col: spot.col, row: spot.row }
    blocked.push(placed)
  }

  const result = layoutOf(nextItems, layout.skipped)
  if (layoutHasOverlap(result, sizes)) return null
  return result
}

/** Nudge a blocker just past the resized rect (right, then down). */
function preferredPushCell(
  resized: Rect,
  blocker: Rect,
  cols: number
): { col: number; row: number } | null {
  const right = { col: resized.col + resized.w, row: blocker.row }
  if (right.col >= 1 && right.col <= cols) return right
  const down = { col: blocker.col, row: resized.row + resized.h }
  if (down.row >= 1) return down
  return null
}

/**
 * Cycle size for one item. Tries each next size in the domain order until one
 * fits (with push); sizes that cannot fit are listed in `skipped` so the UI can
 * warn instead of blocking the whole change.
 */
export function cycleItemSize(
  layout: HaLayout,
  id: string,
  domain: string,
  cols: number,
  sizes: Map<string, Footprint>
): CycleSizeResult {
  const item = layout.items[id]
  if (!item) return { layout, skipped: [], size: null }
  const order = sizeCycleOrder(domain)
  const current = item.size ?? order[0]!
  const start = Math.max(0, order.indexOf(current))
  const skipped: HaCardSize[] = []
  for (let step = 1; step < order.length; step++) {
    const candidate = order[(start + step) % order.length]!
    if (candidate === current) continue
    const next = resizeItem(layout, id, candidate, cols, sizes)
    if (next !== layout) return { layout: next, skipped, size: candidate }
    skipped.push(candidate)
  }
  return { layout, skipped, size: null }
}

/** Cycle display mode for one item (sensors stay on `detail`). */
export function cycleItemMode(layout: HaLayout, id: string, domain: string): HaLayout {
  const item = layout.items[id]
  if (!item) return layout
  if (domain === 'sensor' || domain === 'binary_sensor' || domain === 'climate') return layout
  const mode = cycleMode(item.mode ?? defaultMode({ domain }))
  if (item.mode === mode) return layout
  return layoutOf({ ...layout.items, [id]: { ...item, mode } }, layout.skipped)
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

function occupied(layout: HaLayout, sizes: Map<string, Footprint>, exceptId?: string): Rect[] {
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
export function packDefaults(entities: HaEntity[], cols: number, existing: HaLayout): HaLayout {
  const gridCols = Math.max(1, cols)
  const items: Record<string, HaLayoutItem> = {}

  // Keep known placements that still exist.
  for (const e of entities) {
    const prev = existing.items[e.entityId]
    if (prev) items[e.entityId] = { ...prev }
  }

  const skipped = new Set(existing.skipped ?? [])
  let layout: HaLayout = layoutOf(items, existing.skipped)
  const sizes = new Map(entities.map((e) => [e.entityId, footprint(e, layout.items[e.entityId])]))
  const ordered = [
    ...entities.filter((e) => e.domain === 'climate'),
    ...entities.filter((e) => e.domain !== 'climate'),
  ]

  for (const e of ordered) {
    if (layout.items[e.entityId] || skipped.has(e.entityId)) continue
    const size = footprint(e)
    sizes.set(e.entityId, size)
    const blocked = occupied(layout, sizes)
    const spot = firstFreeCell(gridCols, size, blocked)
    layout = layoutOf(
      {
        ...layout.items,
        [e.entityId]: { col: spot.col, row: spot.row, size: defaultSize(e), mode: defaultMode(e) },
      },
      layout.skipped
    )
  }

  return layout
}

/** Drop layout entries for entities that no longer exist. */
export function pruneLayout(layout: HaLayout, entityIds: Iterable<string>): HaLayout {
  const keep = new Set(entityIds)
  const items: Record<string, HaLayoutItem> = {}
  for (const [id, item] of Object.entries(layout.items)) {
    if (keep.has(id)) items[id] = item
  }
  const skipped = layout.skipped?.filter((id) => keep.has(id))
  return layoutOf(items, skipped)
}

/** Drop a card from the board (Spec 07 — replace hide). */
export function removeItem(layout: HaLayout, id: string): HaLayout {
  if (!(id in layout.items)) return layout
  const items = { ...layout.items }
  delete items[id]
  const skipped = [...new Set([...(layout.skipped ?? []), id])]
  return layoutOf(items, skipped)
}

/**
 * Place an off-board entity at (col, row). Uses default size/mode; falls back to
 * 1×1 when the default footprint does not fit. Returns the same ref when nothing fits.
 */
export function addItemAt(
  layout: HaLayout,
  entity: HaEntity,
  col: number,
  row: number,
  cols: number,
  sizes: Map<string, Footprint>
): HaLayout {
  if (layout.items[entity.entityId]) return layout
  const candidates: HaCardSize[] = [defaultSize(entity), '1x1']
  for (const size of candidates) {
    const fp = parseSize(size)
    if (!fits(col, row, fp, cols)) continue
    const nextSizes = new Map(sizes)
    nextSizes.set(entity.entityId, fp)
    const next = layoutOf(
      {
        ...layout.items,
        [entity.entityId]: { col, row, size, mode: defaultMode(entity) },
      },
      layout.skipped
    )
    if (!layoutHasOverlap(next, nextSizes)) return next
    // Default footprint overlaps a neighbour — shove them aside (same as resize).
    const pushed = pushAsideForResize(next, nextSizes, entity.entityId, cols)
    if (pushed) return pushed
  }
  return layout
}

/** Entities known to HA but not currently on the board. */
export function availableEntities(entities: HaEntity[], layout: HaLayout): HaEntity[] {
  return entities.filter((e) => !layout.items[e.entityId])
}

/** Off-board entities whose name/id/domain contain every query word (any order). */
export function filterAvailableEntities(
  entities: HaEntity[],
  layout: HaLayout,
  query: string
): HaEntity[] {
  const list = availableEntities(entities, layout)
  const q = query.trim().toLowerCase()
  if (!q) return list
  const words = q.split(/\s+/).filter(Boolean)
  return list.filter((e) => {
    const hay = `${e.name} ${e.entityId} ${e.domain}`.toLowerCase()
    return words.every((w) => hay.includes(w))
  })
}

/**
 * Place every off-board entity in a domain or area into free cells (reading order).
 * Stops when the board cannot fit another default footprint.
 */
export function addAllFromGroup(
  layout: HaLayout,
  entities: HaEntity[],
  group: { kind: 'domain' | 'area'; value: string },
  cols: number,
  sizes: Map<string, Footprint>
): HaLayout {
  const candidates = availableEntities(entities, layout).filter((e) =>
    group.kind === 'domain' ? e.domain === group.value : (e.area ?? '') === group.value
  )
  let next = layout
  const nextSizes = new Map(sizes)
  for (const entity of candidates) {
    if (next.items[entity.entityId]) continue
    const size = footprint(entity)
    nextSizes.set(entity.entityId, size)
    const blocked = occupied(next, nextSizes)
    const spot = firstFreeCell(cols, size, blocked)
    const placed = addItemAt(next, entity, spot.col, spot.row, cols, nextSizes)
    if (placed === next) break
    next = placed
  }
  return next
}

/** @deprecated Prefer `addAllFromGroup`. */
export function addAllFromDomain(
  layout: HaLayout,
  entities: HaEntity[],
  domain: string,
  cols: number,
  sizes: Map<string, Footprint>
): HaLayout {
  return addAllFromGroup(layout, entities, { kind: 'domain', value: domain }, cols, sizes)
}

export function visibleEntities(
  entities: HaEntity[],
  layout: HaLayout,
  _opts?: { editMode: boolean }
): HaEntity[] {
  return entities.filter((e) => !!layout.items[e.entityId])
}

/** Sort entities by row then col for stable DOM order (tab / paint). */
export function sortByLayout(entities: HaEntity[], layout: HaLayout): HaEntity[] {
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
export function layoutMaxRow(layout: HaLayout, sizes: Map<string, Footprint>): number {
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

/** Entity id covering a 1×1 cell, if any. */
export function itemAtCell(
  layout: HaLayout,
  sizes: Map<string, Footprint>,
  col: number,
  row: number
): string | null {
  for (const [id, item] of Object.entries(layout.items)) {
    const size = sizes.get(id)
    if (!size) continue
    if (col >= item.col && col < item.col + size.w && row >= item.row && row < item.row + size.h) {
      return id
    }
  }
  return null
}

/** Cell one step outside a footprint in `dir` (top-left of that edge). */
export function cellOutside(
  item: HaLayoutItem,
  size: Footprint,
  dir: LayoutDir
): { col: number; row: number } {
  switch (dir) {
    case 'left':
      return { col: item.col - 1, row: item.row }
    case 'right':
      return { col: item.col + size.w, row: item.row }
    case 'up':
      return { col: item.col, row: item.row - 1 }
    case 'down':
      return { col: item.col, row: item.row + size.h }
  }
}

/**
 * Full edit grid (all columns × content rows + `padRows`). Every cell is a
 * slot so Lit keeps a stable node list while Shift-moving; only `empty` ones
 * show the dashed placeholder.
 */
export function editGridSlots(
  layout: HaLayout,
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

function layoutHasOverlap(layout: HaLayout, sizes: Map<string, Footprint>): boolean {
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
 * Slide one entity one cell toward `dir` (iOS home-screen style).
 * Prefer swapping blockers into the vacated hole; if that cannot fit them,
 * push blockers into free cells instead. Returns the same reference when
 * the slide is impossible.
 */
export function moveItem(
  layout: HaLayout,
  id: string,
  dir: LayoutDir,
  cols: number,
  sizes: Map<string, Footprint>
): HaLayout {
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
  let holeOk = true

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

    if (!placed) {
      holeOk = false
      break
    }
    for (const c of cellsOf(toRect(d.id, placed, dSize))) usedHole.add(cellKey(c.col, c.row))
    nextItems[d.id] = { ...dItem, col: placed.col, row: placed.row }
  }

  if (holeOk) {
    const result = layoutOf(nextItems, layout.skipped)
    if (!layoutHasOverlap(result, sizes)) return result
  }

  // Hole too small (e.g. light into AC) — push blockers into free cells.
  const pushed = layoutOf({ ...layout.items, [id]: { ...item, col, row } }, layout.skipped)
  if (!layoutHasOverlap(pushed, sizes)) return pushed
  return pushAsideForResize(pushed, sizes, id, cols) ?? layout
}
