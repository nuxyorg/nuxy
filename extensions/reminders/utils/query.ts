/**
 * Omnibar filter language for the Reminders tool:
 *   @active @done @missed @all   — state (default: active)
 *   @today                       — due today
 *   @sort:due|created            — ordering (default: due, i.e. time remaining)
 * Everything else is free text (diacritic-insensitive).
 */
import {
  applyToken as coreApplyToken,
  foldDiacritics,
  hasToken as coreHasToken,
  parseTokens,
  removeToken as coreRemoveToken,
  type TokenSpec,
} from '@nuxyorg/core'
import type { Reminder } from '../types.ts'

export const STATE_FILTERS = ['active', 'done', 'missed', 'all'] as const
export type StateFilter = (typeof STATE_FILTERS)[number]

export const SORTS = ['due', 'created'] as const
export type SortKey = (typeof SORTS)[number]

const SPEC: TokenSpec = { flags: [...STATE_FILTERS, 'today'], keys: ['sort'] }

export interface ParsedQuery {
  text: string
  states: StateFilter[]
  today: boolean
  sort: SortKey
}

export function parseQuery(query: string): ParsedQuery {
  const { text, flags, values } = parseTokens(query, SPEC)
  const sort = values.sort?.toLowerCase()
  return {
    text,
    states: STATE_FILTERS.filter((s) => flags.has(s)),
    today: flags.has('today'),
    sort: (SORTS as readonly string[]).includes(sort ?? '') ? (sort as SortKey) : 'due',
  }
}

export function hasToken(query: string, token: string): boolean {
  return coreHasToken(query, token, SPEC)
}

/** Toggles `token` (a same-key value is replaced). */
export function applyToken(query: string, token: string): string {
  return coreApplyToken(query, token, SPEC)
}

export function removeToken(query: string, which: 'all'): string {
  return coreRemoveToken(query, which, SPEC)
}

export function isDone(r: Reminder): boolean {
  return r.firedAt !== undefined
}

function inState(r: Reminder, state: StateFilter): boolean {
  switch (state) {
    case 'all':
      return true
    case 'active':
      return !isDone(r)
    case 'done':
      return isDone(r)
    case 'missed':
      return r.missed === true
  }
}

function sameDay(a: number, b: number): boolean {
  const x = new Date(a)
  const y = new Date(b)
  return (
    x.getFullYear() === y.getFullYear() &&
    x.getMonth() === y.getMonth() &&
    x.getDate() === y.getDate()
  )
}

/** Active reminders first by time remaining, then done ones, most recently fired first. */
function byDue(a: Reminder, b: Reminder): number {
  const da = isDone(a)
  const db = isDone(b)
  if (da !== db) return da ? 1 : -1
  if (da) return (b.firedAt ?? 0) - (a.firedAt ?? 0)
  return a.dueAt - b.dueAt
}

export function filterReminders(list: Reminder[], q: ParsedQuery, now: number): Reminder[] {
  const states: StateFilter[] = q.states.length ? q.states : ['active']
  const words = foldDiacritics(q.text).split(/\s+/).filter(Boolean)
  const rows = list.filter(
    (r) =>
      states.some((s) => inState(r, s)) &&
      (!q.today || sameDay(r.dueAt, now)) &&
      words.every((w) => foldDiacritics(r.text).includes(w))
  )
  return rows.sort(q.sort === 'created' ? (a, b) => b.createdAt - a.createdAt : byDue)
}
