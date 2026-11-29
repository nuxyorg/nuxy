/**
 * Which keys are live in which mode (ported from the React-era
 * `calendar-key-conditions.ts`). Pure predicates over a state snapshot so the
 * routing is explicit and unit-tested; the controller feeds them to `activeOn`.
 */
import type { CalendarView } from '../types.ts'
import { FORM_FIELDS, fieldKind } from './form.ts'

export type CalendarMode = 'list' | 'form' | 'confirm' | 'error'

export interface KeyState {
  mode: CalendarMode
  view: CalendarView
  /** Free text in the omnibar (tokens removed). */
  text: string
  /** Focus is in the list / grid (ArrowDown left the omnibar); see the list focus rule. */
  listFocused: boolean
  /** Month view: focus is in the selected day's event list. */
  dayFocus: boolean
  /** Rows in the agenda (or events of the selected day when `dayFocus`). */
  rowCount: number
  /** The focused event exists and its calendar is writable. */
  currentWritable: boolean
  checkedCount: number
  /** Writable events a delete would remove. */
  deletableCount: number
  formFocus: number
}

export function inForm(s: KeyState): boolean {
  return s.mode === 'form'
}

export function inConfirm(s: KeyState): boolean {
  return s.mode === 'confirm'
}

export function inList(s: KeyState): boolean {
  return s.mode === 'list'
}

/** ↑↓ through agenda rows or the selected day's events. */
export function canNavigateRows(s: KeyState): boolean {
  if (!inList(s)) return false
  if (s.view === 'agenda') return s.rowCount > 0
  return s.dayFocus && s.rowCount > 0
}

/** Arrows over the month grid. ↑↓ also hand focus to / from the omnibar; ←→ need grid focus. */
export function canNavigateGrid(s: KeyState, horizontal: boolean): boolean {
  if (!inList(s) || s.view !== 'month' || s.dayFocus) return false
  return horizontal ? s.listFocused : true
}

export function canChangeMonth(s: KeyState): boolean {
  return inList(s) && s.view === 'month'
}

/** Month view: Enter on a day with events moves focus into its list. */
export function canEnterDay(s: KeyState): boolean {
  return canChangeMonth(s) && s.listFocused && !s.dayFocus && s.rowCount > 0
}

export function canLeaveDay(s: KeyState): boolean {
  return canChangeMonth(s) && s.dayFocus
}

/** Enter on an event opens the edit form (read-only calendars cannot be edited). */
export function canEditCurrent(s: KeyState): boolean {
  if (!inList(s) || !s.currentWritable) return false
  return s.view === 'agenda' ? s.listFocused && s.rowCount > 0 : s.dayFocus
}

/** Space / Ctrl+A multi-select only exists in the agenda. */
export function canToggleRow(s: KeyState): boolean {
  return inList(s) && s.view === 'agenda' && s.listFocused && s.rowCount > 0
}

export function canSelectAll(s: KeyState): boolean {
  return inList(s) && s.view === 'agenda' && s.rowCount > 0 && s.listFocused
}

/** Ctrl+K "Select all": like Ctrl+A, but the palette does not need list focus. */
export function canSelectAllFromMenu(s: KeyState): boolean {
  return inList(s) && s.view === 'agenda' && s.rowCount > 0
}

export function canClearSelection(s: KeyState): boolean {
  return inList(s) && s.checkedCount > 0
}

export function canDelete(s: KeyState): boolean {
  if (!inList(s) || s.deletableCount === 0) return false
  if (s.view === 'agenda') return s.listFocused
  return s.dayFocus
}

/** Ctrl+K "Delete": acts on the visibly selected event(s); no list/day focus needed. */
export function canDeleteFromMenu(s: KeyState): boolean {
  return inList(s) && s.deletableCount > 0
}

export function formFieldKind(s: KeyState): ReturnType<typeof fieldKind> | null {
  if (!inForm(s)) return null
  const field = FORM_FIELDS[s.formFocus]
  return field ? fieldKind(field) : null
}

/** ←→ cycle a select field's options. */
export function canCycleOption(s: KeyState): boolean {
  return formFieldKind(s) === 'select'
}

/** Space flips the all-day toggle (only while it is focused: the omnibar is empty then). */
export function canToggleField(s: KeyState): boolean {
  return formFieldKind(s) === 'toggle'
}
