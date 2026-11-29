export type SpatialDir = 'up' | 'down' | 'left' | 'right'

export interface SpatialRect {
  left: number
  top: number
  right: number
  bottom: number
}

export interface SpatialItem {
  id: string
  rect: SpatialRect
}

/** Controls a hair apart (borders, sub-pixel layout) still count as "ahead". */
const EDGE_TOLERANCE = 2

/** Gap between two 1D ranges; 0 when they overlap. */
function rangeGap(a0: number, a1: number, b0: number, b1: number): number {
  if (b1 < a0) return a0 - b1
  if (b0 > a1) return b0 - a1
  return 0
}

/** `outer` fully encloses `inner` (and is not the same box). */
function contains(outer: SpatialRect, inner: SpatialRect): boolean {
  return (
    outer.left <= inner.left &&
    outer.right >= inner.right &&
    outer.top <= inner.top &&
    outer.bottom >= inner.bottom &&
    (outer.left !== inner.left ||
      outer.right !== inner.right ||
      outer.top !== inner.top ||
      outer.bottom !== inner.bottom)
  )
}

/** `b`'s centre lies in `dir` from `a`'s centre. */
function centreAhead(a: SpatialRect, b: SpatialRect, dir: SpatialDir): boolean {
  const ax = (a.left + a.right) / 2
  const ay = (a.top + a.bottom) / 2
  const bx = (b.left + b.right) / 2
  const by = (b.top + b.bottom) / 2
  switch (dir) {
    case 'right':
      return bx > ax + EDGE_TOLERANCE
    case 'left':
      return bx < ax - EDGE_TOLERANCE
    case 'down':
      return by > ay + EDGE_TOLERANCE
    case 'up':
      return by < ay - EDGE_TOLERANCE
  }
}

/**
 * Next control in `dir` by on-screen geometry (TV-style spatial navigation).
 *
 * - Pass 1: ←/→ only consider controls level with the current one (shared vertical
 *   extent); ↑/↓ consider ones that overlap horizontally or sit within a 45° cone.
 * - Pass 2 (←/→): the flattest control within a 45° cone picks the target row, then the
 *   nearest control in that row wins, e.g. the header power button to the right of the
 *   fan row rather than a closer chip diagonally below.
 * - Pass 3: anything in that direction, so no control is a dead end (e.g. the −/+
 *   buttons left of the fan bars).
 * - Score: gap along the axis + 2 × sideways gap (pass 2: sideways/along slope); ties
 *   go to the closest centre.
 * - Nested controls (e.g. an icon in the gauge's bottom gap): moving between a box and
 *   one inside it compares centres and costs nothing, so ↓ from the gauge enters the
 *   icon and ↑ leaves it; a container is skipped when a control inside it is just as
 *   reachable (↑ from the fan row lands on the icon, not on the gauge around it).
 */
export function spatialMove(
  items: SpatialItem[],
  currentId: string,
  dir: SpatialDir
): string | null {
  const cur = items.find((i) => i.id === currentId)?.rect
  if (!cur) return null
  const horizontal = dir === 'left' || dir === 'right'
  const cx = (cur.left + cur.right) / 2
  const cy = (cur.top + cur.bottom) / 2

  const candidates: Candidate[] = []
  for (const item of items) {
    if (item.id === currentId) continue
    const r = item.rect
    if (contains(cur, r) || contains(r, cur)) {
      if (!centreAhead(cur, r, dir)) continue
      candidates.push({ id: item.id, rect: r, primary: 0, tier: 0, score: 0, tie: 0 })
      continue
    }
    let primary: number
    switch (dir) {
      case 'right':
        if (r.left < cur.right - EDGE_TOLERANCE) continue
        primary = Math.max(0, r.left - cur.right)
        break
      case 'left':
        if (r.right > cur.left + EDGE_TOLERANCE) continue
        primary = Math.max(0, cur.left - r.right)
        break
      case 'down':
        if (r.top < cur.bottom - EDGE_TOLERANCE) continue
        primary = Math.max(0, r.top - cur.bottom)
        break
      case 'up':
        if (r.bottom > cur.top + EDGE_TOLERANCE) continue
        primary = Math.max(0, cur.top - r.bottom)
        break
    }
    const side = horizontal
      ? rangeGap(cur.top, cur.bottom, r.top, r.bottom)
      : rangeGap(cur.left, cur.right, r.left, r.right)
    const inCone = side <= primary
    // 0 = level (←/→) or overlapping/in-cone (↑/↓); 1 = in the 45° cone; 2 = anywhere.
    const tier = side === 0 || (!horizontal && inCone) ? 0 : inCone ? 1 : 2
    candidates.push({
      id: item.id,
      rect: r,
      primary,
      tier,
      // In the cone the flattest path wins (a far control nearly level beats a close
      // diagonal one); elsewhere the nearest, with sideways drift costing double.
      score: tier === 1 ? side / Math.max(primary, 1) : primary + side * 2,
      tie: horizontal
        ? Math.abs((r.top + r.bottom) / 2 - cy)
        : Math.abs((r.left + r.right) / 2 - cx),
    })
  }

  // A container loses to a control inside it in the same pass.
  const ranked = candidates.filter(
    (c) => !candidates.some((o) => o !== c && o.tier === c.tier && contains(c.rect, o.rect))
  )
  // Wider passes only when the narrower ones find nothing, so no control is a dead end.
  const level = pickBest(ranked.filter((c) => c.tier === 0))
  if (level) return level.id
  const flattest = pickBest(ranked.filter((c) => c.tier === 1))
  if (flattest) {
    // The flattest path names the target row; within that row take the nearest control
    // (from the mode chips, ← lands on +, not on the farther − beside it).
    const band = flattest.rect
    const row = ranked.filter((c) =>
      horizontal
        ? rangeGap(band.top, band.bottom, c.rect.top, c.rect.bottom) === 0
        : rangeGap(band.left, band.right, c.rect.left, c.rect.right) === 0
    )
    return row.reduce((a, b) => (b.primary < a.primary ? b : a), flattest).id
  }
  return pickBest(ranked.filter((c) => c.tier === 2))?.id ?? null
}

interface Candidate {
  id: string
  rect: SpatialRect
  /** Gap along the move axis. */
  primary: number
  tier: number
  score: number
  tie: number
}

function pickBest(candidates: Candidate[]): Candidate | null {
  let best: Candidate | null = null
  for (const c of candidates) {
    if (!best || c.score < best.score || (c.score === best.score && c.tie < best.tie)) best = c
  }
  return best
}

const OPPOSITE: Record<SpatialDir, SpatialDir> = {
  up: 'down',
  down: 'up',
  left: 'right',
  right: 'left',
}

export interface NavMemory {
  from: string
  to: string
  dir: SpatialDir
}

/**
 * Spatial move that remembers the last hop: pressing the opposite arrow right after a
 * move returns to where you came from, even if geometry would pick a closer neighbour.
 */
export function spatialMoveWithMemory(
  items: SpatialItem[],
  currentId: string,
  dir: SpatialDir,
  memory: NavMemory | null
): string | null {
  if (
    memory &&
    memory.to === currentId &&
    OPPOSITE[memory.dir] === dir &&
    items.some((i) => i.id === memory.from)
  ) {
    return memory.from
  }
  return spatialMove(items, currentId, dir)
}
