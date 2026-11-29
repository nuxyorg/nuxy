export type GridDir = 'up' | 'down' | 'left' | 'right'

interface Cell {
  row: number
  col: number
}

/** Row/col for each item: wide items take a full row, narrow ones flow in `cols`. */
function layout(count: number, cols: number, isWide: (i: number) => boolean): Cell[] {
  const cells: Cell[] = []
  let row = 0
  let col = 0
  for (let i = 0; i < count; i++) {
    if (isWide(i)) {
      if (col > 0) row++
      cells.push({ row, col: 0 })
      row++
      col = 0
      continue
    }
    cells.push({ row, col })
    col++
    if (col >= cols) {
      row++
      col = 0
    }
  }
  return cells
}

/**
 * Next selected index for arrow keys in a grid where some cards span the full
 * width (climate cards). `-1` means focus belongs to the omnibar.
 */
export function moveGridSelection(
  count: number,
  cols: number,
  isWide: (i: number) => boolean,
  index: number,
  dir: GridDir
): number {
  if (count === 0) return -1
  if (index < 0) return dir === 'down' ? 0 : index
  if (dir === 'left') return index > 0 ? index - 1 : index
  if (dir === 'right') return index + 1 < count ? index + 1 : index

  const cells = layout(count, Math.max(1, cols), isWide)
  const here = cells[index]
  if (!here) return index
  const targetRow = here.row + (dir === 'down' ? 1 : -1)
  if (targetRow < 0) return -1

  let best = -1
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i]!
    if (c.row !== targetRow) continue
    // Last item in the row at or before our column (short rows clamp to their end).
    if (best < 0 || c.col <= here.col) best = i
  }
  return best >= 0 ? best : index
}
