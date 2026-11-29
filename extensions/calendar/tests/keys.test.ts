/* cspell:disable -- Turkish/English date vocabulary and fixtures. */
import { describe, it, expect } from 'vitest'
import {
  canChangeMonth,
  canClearSelection,
  canCycleOption,
  canDelete,
  canDeleteFromMenu,
  canEditCurrent,
  canEnterDay,
  canLeaveDay,
  canNavigateGrid,
  canNavigateRows,
  canSelectAll,
  canSelectAllFromMenu,
  canToggleField,
  canToggleRow,
  type KeyState,
} from '../utils/keys.ts'
import { FORM_FIELDS } from '../utils/form.ts'

function s(overrides: Partial<KeyState> = {}): KeyState {
  return {
    mode: 'list',
    view: 'agenda',
    text: '',
    listFocused: false,
    dayFocus: false,
    rowCount: 3,
    currentWritable: true,
    checkedCount: 0,
    deletableCount: 1,
    formFocus: 0,
    ...overrides,
  }
}

describe('agenda keys', () => {
  it('navigates rows only when there are rows', () => {
    expect(canNavigateRows(s())).toBe(true)
    expect(canNavigateRows(s({ rowCount: 0 }))).toBe(false)
  })

  it('edits only writable events, once a row is selected', () => {
    expect(canEditCurrent(s())).toBe(false) // the omnibar has focus: no row is selected
    expect(canEditCurrent(s({ listFocused: true }))).toBe(true)
    expect(canEditCurrent(s({ listFocused: true, currentWritable: false }))).toBe(false)
  })

  it('Space and Delete need the list to be focused (typing goes to the omnibar)', () => {
    expect(canToggleRow(s())).toBe(false)
    expect(canToggleRow(s({ listFocused: true }))).toBe(true)
    expect(canDelete(s())).toBe(false)
    expect(canDelete(s({ listFocused: true }))).toBe(true)
    expect(canDelete(s({ checkedCount: 2 }))).toBe(false) // checked rows: still needs focus
    expect(canDelete(s({ checkedCount: 2, listFocused: true }))).toBe(true)
    expect(canDelete(s({ listFocused: true, deletableCount: 0 }))).toBe(false)
  })

  it('Ctrl+K acts on the visible selection without list focus (keys still need it)', () => {
    expect(canDelete(s())).toBe(false)
    expect(canDeleteFromMenu(s())).toBe(true)
    expect(canDeleteFromMenu(s({ deletableCount: 0 }))).toBe(false)
    expect(canDeleteFromMenu(s({ mode: 'form' }))).toBe(false)
    expect(canSelectAll(s())).toBe(false)
    expect(canSelectAllFromMenu(s())).toBe(true)
    expect(canSelectAllFromMenu(s({ rowCount: 0 }))).toBe(false)
    expect(canSelectAllFromMenu(s({ view: 'month' }))).toBe(false)
  })

  it('Ctrl+A works when the list is focused (in the omnibar it selects text); Esc clears', () => {
    expect(canSelectAll(s())).toBe(false)
    expect(canSelectAll(s({ listFocused: true }))).toBe(true)
    expect(canSelectAll(s({ checkedCount: 1 }))).toBe(false)
    expect(canClearSelection(s())).toBe(false)
    expect(canClearSelection(s({ checkedCount: 1 }))).toBe(true)
  })

  it('month-only keys are off in the agenda', () => {
    expect(canNavigateGrid(s(), false)).toBe(false)
    expect(canChangeMonth(s())).toBe(false)
    expect(canEnterDay(s())).toBe(false)
  })
})

describe('month keys', () => {
  const month = (o: Partial<KeyState> = {}) => s({ view: 'month', ...o })

  it('↑↓ move focus into / out of the grid; ←→ need grid focus', () => {
    expect(canNavigateGrid(month(), false)).toBe(true)
    expect(canNavigateGrid(month(), true)).toBe(false)
    expect(canNavigateGrid(month({ listFocused: true }), true)).toBe(true)
  })

  it('Enter moves into a day with events, Esc leaves it', () => {
    expect(canEnterDay(month())).toBe(false) // no day is highlighted from the omnibar
    expect(canEnterDay(month({ listFocused: true }))).toBe(true)
    expect(canEnterDay(month({ listFocused: true, rowCount: 0 }))).toBe(false)
    expect(canLeaveDay(month())).toBe(false)
    expect(canLeaveDay(month({ dayFocus: true }))).toBe(true)
  })

  it('inside a day the grid keys stop and row keys start', () => {
    const day = month({ dayFocus: true })
    expect(canNavigateGrid(day, false)).toBe(false)
    expect(canNavigateRows(day)).toBe(true)
    expect(canEditCurrent(day)).toBe(true)
    expect(canDelete(day)).toBe(true)
    expect(canNavigateRows(month())).toBe(false)
    expect(canEditCurrent(month())).toBe(false)
  })

  it('no multi-select in the month view', () => {
    expect(canToggleRow(month({ listFocused: true }))).toBe(false)
    expect(canSelectAll(month({ listFocused: true }))).toBe(false)
  })
})

describe('form and confirm modes', () => {
  const form = (field: string) =>
    s({ mode: 'form', formFocus: FORM_FIELDS.indexOf(field as never) })

  it('list keys are off while the form or a confirmation is open', () => {
    for (const mode of ['form', 'confirm'] as const) {
      const st = s({ mode, listFocused: true, checkedCount: 1 })
      expect(canNavigateRows(st)).toBe(false)
      expect(canEditCurrent(st)).toBe(false)
      expect(canDelete(st)).toBe(false)
      expect(canToggleRow(st)).toBe(false)
      expect(canClearSelection(st)).toBe(false)
    }
  })

  it('←→ cycle only on select fields, Space toggles only the all-day field', () => {
    expect(canCycleOption(form('calendar'))).toBe(true)
    expect(canCycleOption(form('reminder'))).toBe(true)
    expect(canCycleOption(form('title'))).toBe(false)
    expect(canToggleField(form('allDay'))).toBe(true)
    expect(canToggleField(form('title'))).toBe(false)
    expect(canCycleOption(s())).toBe(false)
  })
})
