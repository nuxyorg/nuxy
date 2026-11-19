import { isShellActionClickable } from '@nuxyorg/core'
import type { ShellAction } from '@nuxyorg/core'

/**
 * Chip edges come from getBoundingClientRect (fractional), the bar width from
 * clientWidth (rounded), so a chip that fits can end up to 1px past it.
 */
const SUBPIXEL_SLACK = 1

/**
 * How many leading status-bar chips fit in one line: chips are kept in order
 * while their right edge (px, relative to the bar's left) is within `available`.
 */
export function fitCount(chipRights: number[], available: number): number {
  let count = 0
  for (const right of chipRights) {
    if (right > available + SUBPIXEL_SLACK) break
    count++
  }
  return count
}

/**
 * `fitCount` over DOM rects. Both sides come from getBoundingClientRect: with the
 * app zoom (e.g. 150%) rects are scaled while clientWidth is not, so mixing them
 * hid chips that had plenty of room.
 */
export function fitChips(
  bar: { left: number; width: number },
  chips: Array<{ right: number }>
): number {
  return fitCount(
    chips.map((c) => c.right - bar.left),
    bar.width
  )
}

/**
 * Status-bar hints hidden for lack of room become Ctrl+K entries, so no action
 * is lost. Display-only hints and ones already in the palette are skipped.
 */
export function overflowPaletteActions(
  hints: ShellAction[],
  visibleCount: number,
  existing: ShellAction[]
): ShellAction[] {
  const seen = new Set(existing.map((a) => a.id).filter(Boolean))
  return hints
    .slice(visibleCount)
    .filter((a) => a.handler && isShellActionClickable(a) && !(a.id && seen.has(a.id)))
    .map((a) => ({
      id: a.id ?? `footer-overflow:${a.label}`,
      label: a.label,
      hint: a.hint,
      key: a.key,
      modifiers: a.modifiers,
      section: a.section ?? 'actions',
      showInMenu: true,
      handler: a.handler,
    }))
}
