/* cspell:disable -- Turkish/English reminder vocabulary. */
/**
 * Reminder text → `{ text, dueAt, repeat? }`, on top of the core natural-time parser.
 *
 *   10dk çay · hatırlat 15:30 toplantı · yarın 9'da faturayı öde · in 2h stretch
 *   remind me to call mom in 30 min · her gün 9:00 su iç · every monday 10:00 standup
 *   every weekday 9am · hafta içi her gün 8:30 · her akşam 7'de ilaç · daily 8am
 *
 * Bare numbers never match (the core parser needs a unit, time, keyword or day word).
 * Pure: `now` is injected.
 */
import { foldDiacritics, parseNaturalTime, parseNaturalTimeAll } from '@nuxyorg/core'
import type { ParsedReminder, ParsedWhen, RepeatRule } from '../types.ts'

/** Hour used when only a day is given (`yarın faturayı öde`, `her cuma rapor`). */
export const DEFAULT_HOUR = 9

const B_START = '(?<![\\p{L}\\p{N}])'
const B_END = '(?![\\p{L}\\p{N}])'

const KEYWORD_RE = new RegExp(
  `${B_START}(?:remind\\s+me(?:\\s+to)?|reminder|remind|hatirlatici|hatirlatma|hatirlat)${B_END}`,
  'u'
)

const WEEKDAYS: Record<string, number> = {
  pazartesi: 1,
  sali: 2,
  carsamba: 3,
  persembe: 4,
  cumartesi: 6,
  cuma: 5,
  pazar: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
  sunday: 0,
  mon: 1,
  tues: 2,
  tue: 2,
  wed: 3,
  thurs: 4,
  thur: 4,
  thu: 4,
  fri: 5,
  sat: 6,
  sun: 0,
}
const WEEKDAY_ALT = Object.keys(WEEKDAYS)
  .sort((a, b) => b.length - a.length)
  .join('|')

interface RepeatPattern {
  re: RegExp
  rule: (m: RegExpExecArray) => Omit<RepeatRule, 'at'>
}

const rx = (src: string): RegExp => new RegExp(`${B_START}(?:${src})${B_END}`, 'u')

const REPEAT_PATTERNS: RepeatPattern[] = [
  {
    re: rx('her\\s+hafta\\s*ici(?:\\s+gun(?:u|leri)?)?|hafta\\s*ici(?:\\s+her\\s+gun)?'),
    rule: () => ({ every: 'weekday' }),
  },
  { re: rx('every\\s+weekday|on\\s+weekdays|weekdays'), rule: () => ({ every: 'weekday' }) },
  {
    re: rx(`(?:her|every)\\s+(${WEEKDAY_ALT})(?:\\s+gunu)?`),
    rule: (m) => ({ every: 'week', day: WEEKDAYS[m[1]] }),
  },
  { re: rx('her\\s*gun|gunluk|every\\s*day|daily'), rule: () => ({ every: 'day' }) },
  // "her sabah 9" / "every evening": only the quantifier is consumed, the period stays a time.
  {
    re: new RegExp(
      `${B_START}(?:her|every)(?=\\s+(?:sabah|aksam|gece|ogle|morning|evening|night|afternoon))`,
      'u'
    ),
    rule: () => ({ every: 'day' }),
  },
  { re: rx('her\\s+hafta|haftalik|every\\s+week|weekly'), rule: () => ({ every: 'week' }) },
]

function clean(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .replace(/^[\s,;:\-–—]+|[\s,;:\-–—]+$/g, '')
    .trim()
}

/** Removes `[start, end)` (indices are shared by the text and its fold). */
function cut(text: string, start: number, end: number): string {
  return `${text.slice(0, start)} ${text.slice(end)}`
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

function hhmm(d: Date): string {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** First moment strictly after `after` that matches `rule` (local wall clock, DST-safe). */
export function nextOccurrence(rule: RepeatRule, after: number): number {
  const [h, m] = rule.at.split(':').map((n) => parseInt(n, 10))
  const base = new Date(after)
  for (let i = 0; i <= 8; i++) {
    const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + i, h, m, 0, 0)
    if (d.getTime() <= after) continue
    const wd = d.getDay()
    if (rule.every === 'weekday' && (wd === 0 || wd === 6)) continue
    if (rule.every === 'week' && rule.day !== undefined && wd !== rule.day) continue
    return d.getTime()
  }
  return after + 86_400_000
}

interface Extracted {
  text: string
  keyword: boolean
  repeat: Omit<RepeatRule, 'at'> | null
}

function extract(input: string): Extracted {
  let text = input
  const kw = KEYWORD_RE.exec(foldDiacritics(text))
  if (kw) text = cut(text, kw.index, kw.index + kw[0].length)
  let repeat: Extracted['repeat'] = null
  const folded = foldDiacritics(text)
  for (const p of REPEAT_PATTERNS) {
    const m = p.re.exec(folded)
    if (!m) continue
    repeat = p.rule(m)
    text = cut(text, m.index, m.index + m[0].length)
    break
  }
  return { text: clean(text), keyword: kw !== null, repeat }
}

function parseRepeat(
  text: string,
  base: Omit<RepeatRule, 'at'>,
  now: number
): { rule: RepeatRule; dueAt: number; rest: string } | null {
  const m = parseNaturalTime(text, { now, ambiguousHours: 'as-is' })
  let at = `${pad(DEFAULT_HOUR)}:00`
  let rest = text
  let day = base.day
  if (m?.kind === 'datetime') {
    at = hhmm(m.at)
    rest = m.rest
  } else if (m?.kind === 'date' && base.every === 'week' && day === undefined) {
    day = m.at.getDay()
    rest = m.rest
  } else if (m?.kind === 'duration') {
    return null
  }
  if (base.every === 'week' && day === undefined) day = new Date(now).getDay()
  const rule: RepeatRule = base.every === 'week' ? { every: 'week', day, at } : { ...base, at }
  return { rule, dueAt: nextOccurrence(rule, now), rest: clean(rest) }
}

/** Resolves the one-off time in `text`: `{ dueAt, rest, dateOnly }` or null. */
function parseOnce(
  text: string,
  now: number
): { dueAt: number; rest: string; dateOnly: boolean; vague: boolean } | null {
  const { matches, rest } = parseNaturalTimeAll(text, { now })
  const first = matches[0]
  if (!first) return null
  if (first.kind !== 'date') {
    return { dueAt: first.at.getTime(), rest: first.rest, dateOnly: false, vague: !!first.vague }
  }
  // "yarın toplantı 9'da": a date and a separate time combine.
  const time = matches.find((m) => m.kind === 'datetime')
  const d = first.at
  if (time) {
    const at = new Date(
      d.getFullYear(),
      d.getMonth(),
      d.getDate(),
      time.at.getHours(),
      time.at.getMinutes()
    )
    return { dueAt: at.getTime(), rest, dateOnly: false, vague: false }
  }
  const at = new Date(d.getFullYear(), d.getMonth(), d.getDate(), DEFAULT_HOUR, 0)
  return { dueAt: at.getTime(), rest: first.rest, dateOnly: true, vague: false }
}

/**
 * Parses omnibar text into a reminder.
 *
 * @returns null when there is no time expression, the time is in the past, or a
 * bare date (`mon`) has neither a label nor a keyword.
 */
export function parseReminderInput(input: string, now: number = Date.now()): ParsedReminder | null {
  if (!input.trim()) return null
  const { text, keyword, repeat } = extract(input)

  if (repeat) {
    const r = parseRepeat(text, repeat, now)
    if (!r) return null
    return { text: r.rest, dueAt: r.dueAt, repeat: r.rule, keyword }
  }

  const once = parseOnce(text, now)
  if (!once || once.dueAt <= now) return null
  // A bare "gece"/"akşam" is usually part of the text ("gece ışığı"), not a time.
  if (once.vague && !keyword) return null
  const label = clean(once.rest)
  if (once.dateOnly && !label && !keyword) return null
  return { text: label, dueAt: once.dueAt, keyword }
}

/**
 * Parses the edit form's time field (`yarın 09:00`, `2026-11-12 09:00`, `her gün 8:00`).
 * Leftover words are ignored.
 */
export function parseWhen(input: string, now: number = Date.now()): ParsedWhen | null {
  if (!input.trim()) return null
  const { text, repeat } = extract(input)
  if (repeat) {
    const r = parseRepeat(text, repeat, now)
    return r ? { dueAt: r.dueAt, repeat: r.rule } : null
  }
  const once = parseOnce(text, now)
  if (!once || once.dueAt <= now) return null
  return { dueAt: once.dueAt }
}

/** `YYYY-MM-DD HH:MM` — a form value that {@link parseWhen} reads back. */
export function formatWhenInput(dueAt: number): string {
  const d = new Date(dueAt)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${hhmm(d)}`
}

const EN_WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

/** Form value for a repeat rule that {@link parseWhen} reads back (`every monday 10:00`). */
export function formatRepeatInput(rule: RepeatRule): string {
  if (rule.every === 'week') return `every ${EN_WEEKDAYS[rule.day ?? 1]} ${rule.at}`
  return `every ${rule.every === 'weekday' ? 'weekday' : 'day'} ${rule.at}`
}
