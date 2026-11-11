// cspell:words durumu hava havadurumu icin nasil tenki yarın
import { foldDiacritics, parseNaturalTimeAll, parseTokens, type TokenSpec } from '@nuxyorg/core'
import type { TempUnit } from '../types.ts'

/** Tool query language: `@hourly`, `@daily` (right panel focus), `@units:c|f`. */
export const TOOL_TOKEN_SPEC: TokenSpec = { flags: ['hourly', 'daily'], keys: ['units'] }
export const FOCUS_FLAGS = ['hourly', 'daily'] as const
export const UNIT_VALUES: readonly TempUnit[] = ['c', 'f']

export type Focus = (typeof FOCUS_FLAGS)[number]

export interface ToolQuery {
  text: string
  focus: Focus | null
  units: TempUnit | null
}

export function parseToolQuery(query: string): ToolQuery {
  const parsed = parseTokens(query, TOOL_TOKEN_SPEC)
  const focus = FOCUS_FLAGS.find((f) => parsed.flags.has(f)) ?? null
  const unit = parsed.values.units?.toLowerCase()
  return {
    text: parsed.text.trim(),
    focus,
    units: unit === 'c' || unit === 'f' ? unit : null,
  }
}

/** Folded words that make a query a weather query. */
const KEYWORDS = new Set(['hava', 'havadurumu', 'weather', 'forecast', 'tenki'])
/** Dropped only when a keyword is present (`hava durumu`, `weather in london`). */
const FILLERS = new Set(['durumu', 'in', 'for', 'at', 'icin', 'nasil'])
/** Japanese "weather", optionally with the possessive particle before it. */
const JA_WEATHER = /の?天気(?:予報)?/g

/** Days ahead the forecast covers (0 = today). */
export const MAX_DAY_OFFSET = 6

export interface InlineQuery {
  /** City text as typed (empty → default location). */
  city: string
  /** 0 = today, 1 = tomorrow, … */
  dayOffset: number
}

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

/**
 * Recognizes an omnibar weather query: `hava`, `weather`, `hava ankara`,
 * `ankara hava yarın`, `ankara'da hava`, `new york weather friday`, `東京の天気`.
 *
 * @returns `null` when the text has no weather keyword or names a day outside
 *   the 7-day forecast.
 */
export function parseInlineQuery(text: string, now: Date = new Date()): InlineQuery | null {
  let rest = text.trim()
  if (!rest) return null
  let hasKeyword = false
  if (rest.includes('天気')) {
    hasKeyword = true
    rest = rest.replace(JA_WEATHER, ' ')
  }
  const words = rest.split(/\s+/).filter(Boolean)
  const kept = words.filter((w) => {
    if (KEYWORDS.has(foldDiacritics(w))) {
      hasKeyword = true
      return false
    }
    return true
  })
  if (!hasKeyword) return null

  let dayOffset = 0
  let remaining = kept.join(' ')
  const { matches, rest: afterTime } = parseNaturalTimeAll(remaining, { now })
  const day = matches.find((m) => m.kind === 'date' || m.kind === 'datetime')
  if (day) {
    dayOffset = Math.round((startOfDay(day.at) - startOfDay(now)) / 86_400_000)
    if (dayOffset < 0 || dayOffset > MAX_DAY_OFFSET) return null
    remaining = afterTime
  }

  const city = remaining
    .split(/\s+/)
    .filter((w) => w && !FILLERS.has(foldDiacritics(w)))
    // Turkish case suffixes after an apostrophe: ankara'da, izmir'in.
    .map((w) => w.replace(/['’][\p{L}]*$/u, ''))
    .filter(Boolean)
    .join(' ')
  return { city, dayOffset }
}

/** The query with its free text removed (tokens kept), e.g. after adding a city. */
export function tokensOnly(query: string): string {
  return parseTokens(query, TOOL_TOKEN_SPEC)
    .tokens.filter((tok) => tok.kind !== 'text')
    .map((tok) => tok.raw)
    .join(' ')
}
