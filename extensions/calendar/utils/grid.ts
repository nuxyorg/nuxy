// cspell:words prefs rrule rrggbb gobject caldav neighbour colours colour freqs
/**
 * Month grid and day arithmetic (ported from the React-era `calendarGrid.ts` +
 * `calendar-utils.ts`). All maths uses local `Date` construction, so it is
 * DST-safe wall-clock arithmetic.
 */

export interface GridCell {
  day: number
  /** -1 = previous month, 0 = current, 1 = next month. */
  monthOffset: -1 | 0 | 1
}

export const DAY_MS = 86_400_000

export function getDaysInMonth(year: number, month: number): number {
  return new Date(year, month + 1, 0).getDate()
}

/**
 * A 6×7 (42-cell) grid for `year`/`month`, padded with neighbour-month days.
 * `compact` drops trailing weeks that hold only next-month days (4–6 weeks).
 */
export function buildGrid(year: number, month: number, weekStart = 1, compact = false): GridCell[] {
  const total = getDaysInMonth(year, month)
  const firstWeekday = (new Date(year, month, 1).getDay() - weekStart + 7) % 7
  const prevTotal = getDaysInMonth(year, month - 1)
  const cells: GridCell[] = []
  for (let i = firstWeekday; i > 0; i--) cells.push({ day: prevTotal - i + 1, monthOffset: -1 })
  for (let d = 1; d <= total; d++) cells.push({ day: d, monthOffset: 0 })
  let next = 1
  const target = compact ? Math.ceil(cells.length / 7) * 7 : 42
  while (cells.length < target) cells.push({ day: next++, monthOffset: 1 })
  return cells
}

/** The real date of a grid cell. */
export function gridCellDate(year: number, month: number, cell: GridCell): Date {
  return new Date(year, month + cell.monthOffset, cell.day)
}

export function startOfDay(date: Date | number): Date {
  const d = new Date(date)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

/** Local midnight `delta` days after `date`. */
export function shiftDays(date: Date | number, delta: number): Date {
  const d = new Date(date)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + delta)
}

/** Same day `delta` months later, clamped to the target month's length. */
export function addMonths(date: Date, delta: number): Date {
  const first = new Date(date.getFullYear(), date.getMonth() + delta, 1)
  const day = Math.min(date.getDate(), getDaysInMonth(first.getFullYear(), first.getMonth()))
  return new Date(first.getFullYear(), first.getMonth(), day)
}

export function startOfMonth(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), 1)
}

const pad = (n: number): string => String(n).padStart(2, '0')

/** Local `YYYY-MM-DD`. */
export function dayKey(date: Date | number): string {
  const d = new Date(date)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Local `YYYY-MM` (month cache key). */
export function monthKey(date: Date | number): string {
  const d = new Date(date)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
}

export function sameDay(a: Date | number, b: Date | number): boolean {
  return dayKey(a) === dayKey(b)
}

/** Short weekday names starting at `weekStart` (0 = Sunday), localized with `Intl`. */
export function weekdayLabels(weekStart: number, locale: string): string[] {
  const fmt = new Intl.DateTimeFormat(locale, { weekday: 'short' })
  // 2023-01-01 was a Sunday.
  return Array.from({ length: 7 }, (_, i) =>
    fmt.format(new Date(2023, 0, 1 + ((weekStart + i) % 7)))
  )
}
