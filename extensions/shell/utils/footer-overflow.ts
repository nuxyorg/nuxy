import { isShellActionClickable } from '@nuxyorg/core'
import type { ShellAction } from '@nuxyorg/core'

/**
 * How many leading status-bar chips fit in one line: chips are kept in order
 * while their right edge (px, relative to the bar's left) is within `available`.
 */
export function fitCount(chipRights: number[], available: number): number {
  let count = 0
  for (const right of chipRights) {
    if (right > available) break
    count++
  }
  return count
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
