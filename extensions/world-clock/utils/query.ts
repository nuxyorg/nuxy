/* cspell:disable -- Turkish/English/Japanese filler words. */
import { parseNaturalTime, parseTokens, type NaturalTimeMatch } from '@nuxyorg/core'
import type { City, SortKey } from '../types.ts'
import { fold, type CityIndex } from './cities.ts'
import { wallClock, wallToUtc } from './tz.ts'

export type Place = { kind: 'local'; tz: string } | { kind: 'city'; city: City }

export type InlineQuery =
  | { kind: 'clock'; city: City }
  | { kind: 'list' }
  | { kind: 'convert'; source: Place; target: Place; at: Date; matched: string }

export interface QueryOptions {
  now: Date | number
  localTz: string
}

export const SORTS: readonly SortKey[] = ['offset', 'name', 'added']
export const TOKEN_SPEC = { keys: ['sort'] as const }

/** Words that may surround a city/time without changing the meaning. */
const FILLER = new Set([
  'saat',
  'saati',
  'time',
  'clock',
  'kac',
  'kacta',
  'ne',
  'olur',
  'su',
  'an',
  'simdi',
  'what',
  'whats',
  "what's",
  'is',
  'it',
  'the',
  'now',
  'current',
  'currently',
  'in',
  'at',
  'to',
  'into',
  'from',
  'my',
  'de',
  'da',
  'zaman',
  '時間',
  '何時',
  '今',
  'は',
  'の',
  'で',
  'に',
  'から',
  '?',
  '→',
  '->',
  '=>',
  '=',
])

const LIST_QUERIES = new Set([
  'saat',
  'saatler',
  'time',
  'clock',
  'clocks',
  'world clock',
  'world clocks',
  'world time',
  'dunya saati',
  'dunya saatleri',
  '時計',
  '世界時計',
])

const LOCAL_WORDS = new Set(['local', 'here', 'yerel', 'burada', 'burasi'])
const SOURCE_SUFFIXES = new Set(['dan', 'den', 'tan', 'ten', 'ndan', 'nden'])
const TARGET_SUFFIXES = new Set([
  'da',
  'de',
  'ta',
  'te',
  'a',
  'e',
  'ya',
  'ye',
  'na',
  'ne',
  'nda',
  'nde',
])
const SEPARATOR_RE = /(→|->|=>|=)|(?:^|\s)(in|to|into)(?=\s|$)/

/** A local `Date` whose local fields show the wall clock of `tz` at `now`. */
function wallAsLocalDate(now: Date | number, tz: string): Date {
  const w = wallClock(now, tz)
  return new Date(w.year, w.month - 1, w.day, w.hour, w.minute, w.second)
}

export interface TimeInZone {
  at: Date
  match: NaturalTimeMatch
}

/**
 * Parses the first clock time in `text` as a wall time in `tz` ("15:00",
 * "yarın 10:00", "9 mart 3pm"). Relative dates are the zone's own today/tomorrow,
 * and the UTC instant is computed for that date, so DST is always right.
 * Durations and date-only matches return null.
 */
export function parseTimeIn(text: string, tz: string, now: Date | number): TimeInZone | null {
  const match = parseNaturalTime(text, {
    now: wallAsLocalDate(now, tz),
    rollPastTimes: false,
    ambiguousHours: 'as-is',
  })
  if (!match || match.kind !== 'datetime') return null
  const a = match.at
  const at = wallToUtc(
    {
      year: a.getFullYear(),
      month: a.getMonth() + 1,
      day: a.getDate(),
      hour: a.getHours(),
      minute: a.getMinutes(),
    },
    tz
  )
  return { at, match }
}

interface Mention {
  place: Place
  start: number
  end: number
  suffix: string
}

function words(text: string): Array<{ word: string; start: number }> {
  const out: Array<{ word: string; start: number }> = []
  const re = /→|->|=>|=|\?|[^\s?!.,;:→=]+/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) out.push({ word: m[0], start: m.index })
  return out
}

/** Places mentioned in `text` (cities and "local"/"burada"), outside `skip`. */
function findPlaces(
  text: string,
  index: CityIndex,
  localTz: string,
  skip: [number, number] | null
): Mention[] {
  const overlaps = (s: number, e: number): boolean => !!skip && s < skip[1] && skip[0] < e
  const mentions: Mention[] = index
    .findInText(text)
    .filter((m) => !overlaps(m.start, m.end))
    .map((m) => ({
      place: { kind: 'city', city: m.city },
      start: m.start,
      end: m.end,
      suffix: m.suffix,
    }))
  const folded = fold(text)
  for (const w of words(folded)) {
    const [base, suffix = ''] = w.word.split("'")
    if (!LOCAL_WORDS.has(base) || overlaps(w.start, w.start + w.word.length)) continue
    if (
      mentions.some((m) => w.start < m.end + 1 + m.suffix.length && m.start < w.start + base.length)
    )
      continue
    mentions.push({
      place: { kind: 'local', tz: localTz },
      start: w.start,
      end: w.start + base.length,
      suffix,
    })
  }
  return mentions.sort((a, b) => a.start - b.start)
}

/** True when everything outside the given spans is filler words / separators. */
function onlyFiller(text: string, spans: Array<[number, number]>): boolean {
  const folded = fold(text)
  let rest = ''
  for (let i = 0; i < folded.length; i++) {
    rest += spans.some(([s, e]) => i >= s && i < e) ? ' ' : folded[i]
  }
  return words(rest).every((w) => FILLER.has(w.word))
}

function mentionSpan(m: Mention): [number, number] {
  return [m.start, m.end + (m.suffix ? m.suffix.length + 1 : 0)]
}

function samePlace(a: Place, b: Place): boolean {
  if (a.kind === 'local' && b.kind === 'local') return true
  return a.kind === 'city' && b.kind === 'city' && a.city.id === b.city.id
}

function assignRoles(
  text: string,
  mentions: Mention[]
): { source: Mention | null; target: Mention | null } {
  const folded = fold(text)
  const sep = SEPARATOR_RE.exec(folded)
  const sepAt = sep ? sep.index + (sep[0].length - (sep[1] ?? sep[2]).length) : -1
  const wordList = words(folded)
  const prevWord = (start: number): string =>
    [...wordList].reverse().find((w) => w.start < start)?.word ?? ''

  let source: Mention | null = null
  let target: Mention | null = null
  const loose: Mention[] = []
  for (const m of mentions) {
    const prev = prevWord(m.start)
    if (SOURCE_SUFFIXES.has(m.suffix) || prev === 'from') source ??= m
    else if (TARGET_SUFFIXES.has(m.suffix) || ['in', 'to', 'into'].includes(prev)) target ??= m
    else if (sepAt >= 0 && m.start > sepAt) target ??= m
    else if (sepAt >= 0) source ??= m
    else loose.push(m)
  }
  if (loose.length >= 2 && !source && !target) {
    source = loose[0]
    target = loose[loose.length - 1]
  } else if (loose.length > 0) {
    if (!target) target = loose[loose.length - 1]
    else if (!source) source = loose[0]
  }
  return { source, target }
}

/**
 * Understands omnibar text for the inline cards:
 * - `tokyo`, `tokyo saat`, `saat tokyo`, `time in tokyo` → `clock`
 * - `saat`, `time`, `world clock` → `list`
 * - `15:00 tokyo`, `3pm istanbul in new york`, `istanbul 15:00 → tokyo`,
 *   `tokyo'da 15:00`, `new york'tan 9:00 istanbul'a` → `convert`
 *
 * Role rules: `from`/ablative suffix (`'dan`) marks the source; `in`/`to`/`→`
 * or a locative/dative suffix (`'da`, `'a`) marks the target; two bare cities
 * are source then target; a single bare city is the target (source = local).
 * Anything else left in the text (e.g. `tokyo drift`) → null.
 */
export function parseInlineQuery(
  text: string,
  index: CityIndex,
  opts: QueryOptions
): InlineQuery | null {
  const trimmed = text.trim()
  if (!trimmed) return null
  const normalized = fold(trimmed)
    .replace(/[?!.]+$/, '')
    .trim()
  if (LIST_QUERIES.has(normalized)) return { kind: 'list' }

  const localTime = parseNaturalTime(trimmed, {
    now: wallAsLocalDate(opts.now, opts.localTz),
    rollPastTimes: false,
    ambiguousHours: 'as-is',
  })
  if (localTime && localTime.kind !== 'datetime') return null
  const timeSpan: [number, number] | null = localTime
    ? [localTime.consumed[0], localTime.consumed[1]]
    : null

  const mentions = findPlaces(trimmed, index, opts.localTz, timeSpan)
  if (mentions.length === 0) return null
  const spans = mentions.map(mentionSpan)
  if (timeSpan) spans.push(timeSpan)
  if (!onlyFiller(trimmed, spans)) return null

  if (!localTime) {
    const cities = mentions.filter((m) => m.place.kind === 'city')
    if (mentions.length !== 1 || cities.length !== 1) return null
    return { kind: 'clock', city: (cities[0].place as { city: City }).city }
  }

  const roles = assignRoles(trimmed, mentions)
  const local: Place = { kind: 'local', tz: opts.localTz }
  const source = roles.source?.place ?? local
  const target = roles.target?.place ?? local
  if (samePlace(source, target)) return null
  const tz = source.kind === 'city' ? source.city.tz : source.tz
  const parsed = parseTimeIn(trimmed, tz, opts.now)
  if (!parsed) return null
  return { kind: 'convert', source, target, at: parsed.at, matched: parsed.match.matched }
}

export interface ToolQuery {
  sort: SortKey | null
  /** Free text left for filtering / city search. */
  text: string
  /** A time was typed: the meeting planner shows every city at that instant. */
  planner: { at: Date; source: Place; matched: string } | null
}

/** Parses the tool's omnibar text: `@sort:x`, a planner time, and free text. */
export function parseToolQuery(query: string, index: CityIndex, opts: QueryOptions): ToolQuery {
  const parsed = parseTokens(query, { keys: ['sort'] })
  const sortValue = parsed.values.sort as SortKey | undefined
  const sort = sortValue && SORTS.includes(sortValue) ? sortValue : null
  const free = parsed.text.trim()
  const local: Place = { kind: 'local', tz: opts.localTz }

  const localTime = free ? parseTimeIn(free, opts.localTz, opts.now) : null
  if (!localTime) return { sort, text: free, planner: null }

  const span = localTime.match.consumed
  const mentions = findPlaces(free, index, opts.localTz, [span[0], span[1]])
  const first = mentions[0]
  const source = first?.place ?? local
  const spans: Array<[number, number]> = [[span[0], span[1]]]
  if (first) spans.push(mentionSpan(first))
  let rest = ''
  for (let i = 0; i < free.length; i++)
    rest += spans.some(([s, e]) => i >= s && i < e) ? ' ' : free[i]
  const at =
    source.kind === 'city'
      ? (parseTimeIn(free, source.city.tz, opts.now)?.at ?? localTime.at)
      : localTime.at
  return {
    sort,
    text: rest.replace(/\s+/g, ' ').trim(),
    planner: { at, source, matched: localTime.match.matched },
  }
}
