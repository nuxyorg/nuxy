import type { ShellAction } from '@nuxyorg/core'
import { pairedKeyAction, type PairedKeyActionOptions } from './paired-key-action'

/**
 * List focus rule (see rules/EXTENSION_GUIDE.md, "List focus").
 *
 * The selected index doubles as the focus location:
 * - `-1` (`OMNIBAR_INDEX`): the omnibar has focus and **no row is selected**;
 * - `>= 0`: the list has focus and that row is selected.
 *
 * ArrowDown from the omnibar hands focus to the first row (the omnibar is
 * disabled, so single keys reach the tool); ArrowUp on the first row hands it
 * back. Keys that act on a row without a modifier (Space, Delete, letters) are
 * only active while `listHasFocus(index)`.
 */
export const OMNIBAR_INDEX = -1

export function listHasFocus(index: number): boolean {
  return index >= 0
}

/** Tell the shell where focus went when the index crosses the omnibar boundary. */
export function syncOmniBarFocus(prev: number, next: number): void {
  if (prev < 0 && next >= 0) window.core?.shell?.controlOmniBar?.('hide')
  else if (prev >= 0 && next < 0) window.core?.shell?.controlOmniBar?.('show')
}

/**
 * Next index after moving by `delta` (±1 in a list, ±cols in a grid, or a page)
 * among `count` rows, without side effects. Leaving the top returns to the
 * omnibar (`-1`); moving past the end stops on the last row. From the omnibar,
 * any step down lands on row 0.
 */
export function nextListIndex(current: number, delta: number, count: number): number {
  if (current < 0) return delta > 0 && count > 0 ? 0 : OMNIBAR_INDEX
  const next = current + delta
  if (next < 0) return OMNIBAR_INDEX
  if (next >= count) return count > 0 ? count - 1 : OMNIBAR_INDEX
  return next
}

/** `nextListIndex`, telling the shell when focus crosses the omnibar boundary. */
export function moveListFocus(current: number, delta: number, count: number): number {
  const next = nextListIndex(current, delta, count)
  syncOmniBarFocus(current, next)
  return next
}

/** Keep the index valid after the rows changed; an emptied list returns focus to the omnibar. */
export function clampListFocus(current: number, count: number): number {
  if (current < 0) return current
  const next = count > 0 ? Math.min(current, count - 1) : OMNIBAR_INDEX
  syncOmniBarFocus(current, next)
  return next
}

/** Return focus to the omnibar (the query changed, a view was left). */
export function releaseListFocus(current: number): number {
  syncOmniBarFocus(current, OMNIBAR_INDEX)
  return OMNIBAR_INDEX
}

/**
 * For controllers that set the index in many places: sync the omnibar on every
 * store change where the index crosses `-1`. Returns the unsubscribe function.
 */
export function bindListFocus<S>(
  store: { getState: () => S; subscribe: (listener: () => void) => () => unknown },
  getIndex: (state: S) => number
): () => void {
  let prev = getIndex(store.getState())
  const off = store.subscribe(() => {
    const next = getIndex(store.getState())
    if (next === prev) return
    const from = prev
    prev = next
    syncOmniBarFocus(from, next)
  })
  return () => {
    off()
  }
}

export interface ListNavKeyActionOptions extends Omit<
  PairedKeyActionOptions,
  'negative' | 'positive' | 'axis' | 'modifiers'
> {
  getIndex: () => number
  setIndex: (index: number) => void
  getCount: () => number
}

/** ↑↓ footer action implementing the omnibar ⇄ list handoff. */
export function listNavKeyAction(options: ListNavKeyActionOptions): ShellAction {
  const { getIndex, setIndex, getCount, ...rest } = options
  const step = (delta: number) => {
    const current = getIndex()
    const next = moveListFocus(current, delta, getCount())
    if (next !== current) setIndex(next)
  }
  return pairedKeyAction({
    allowRepeat: true,
    ...rest,
    negative: () => step(-1),
    positive: () => step(1),
  })
}
