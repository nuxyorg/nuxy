/* cspell:disable -- city names and aliases in several languages. */
import { foldDiacritics } from '@nuxyorg/core'
import type { City } from '../types.ts'

/**
 * City / alias → IANA zone. Ported from the old time-calculator extension and
 * extended with Turkish and Japanese names. Used to rank ambiguous GWeather
 * matches and as the fallback catalog when GWeather is unavailable.
 */
export const CITY_TO_TZ: Record<string, string> = {
  london: 'Europe/London',
  gmt: 'Europe/London',
  utc: 'UTC',
  'new york': 'America/New_York',
  newyork: 'America/New_York',
  nyc: 'America/New_York',
  'new york city': 'America/New_York',
  'los angeles': 'America/Los_Angeles',
  la: 'America/Los_Angeles',
  chicago: 'America/Chicago',
  toronto: 'America/Toronto',
  vancouver: 'America/Vancouver',
  montreal: 'America/Toronto',
  'sao paulo': 'America/Sao_Paulo',
  'buenos aires': 'America/Argentina/Buenos_Aires',
  lima: 'America/Lima',
  bogota: 'America/Bogota',
  mexico: 'America/Mexico_City',
  'mexico city': 'America/Mexico_City',
  paris: 'Europe/Paris',
  berlin: 'Europe/Berlin',
  madrid: 'Europe/Madrid',
  rome: 'Europe/Rome',
  amsterdam: 'Europe/Amsterdam',
  brussels: 'Europe/Brussels',
  zurich: 'Europe/Zurich',
  vienna: 'Europe/Vienna',
  stockholm: 'Europe/Stockholm',
  oslo: 'Europe/Oslo',
  copenhagen: 'Europe/Copenhagen',
  helsinki: 'Europe/Helsinki',
  warsaw: 'Europe/Warsaw',
  prague: 'Europe/Prague',
  budapest: 'Europe/Budapest',
  bucharest: 'Europe/Bucharest',
  athens: 'Europe/Athens',
  istanbul: 'Europe/Istanbul',
  ankara: 'Europe/Istanbul',
  izmir: 'Europe/Istanbul',
  moscow: 'Europe/Moscow',
  kiev: 'Europe/Kyiv',
  kyiv: 'Europe/Kyiv',
  dubai: 'Asia/Dubai',
  riyadh: 'Asia/Riyadh',
  doha: 'Asia/Qatar',
  kuwait: 'Asia/Kuwait',
  karachi: 'Asia/Karachi',
  mumbai: 'Asia/Kolkata',
  delhi: 'Asia/Kolkata',
  bangalore: 'Asia/Kolkata',
  kolkata: 'Asia/Kolkata',
  dhaka: 'Asia/Dhaka',
  kathmandu: 'Asia/Kathmandu',
  colombo: 'Asia/Colombo',
  yangon: 'Asia/Yangon',
  bangkok: 'Asia/Bangkok',
  jakarta: 'Asia/Jakarta',
  singapore: 'Asia/Singapore',
  'kuala lumpur': 'Asia/Kuala_Lumpur',
  manila: 'Asia/Manila',
  taipei: 'Asia/Taipei',
  'hong kong': 'Asia/Hong_Kong',
  beijing: 'Asia/Shanghai',
  shanghai: 'Asia/Shanghai',
  seoul: 'Asia/Seoul',
  tokyo: 'Asia/Tokyo',
  osaka: 'Asia/Tokyo',
  sydney: 'Australia/Sydney',
  melbourne: 'Australia/Melbourne',
  brisbane: 'Australia/Brisbane',
  perth: 'Australia/Perth',
  auckland: 'Pacific/Auckland',
  honolulu: 'Pacific/Honolulu',
  hawaii: 'Pacific/Honolulu',
  anchorage: 'America/Anchorage',
  seattle: 'America/Los_Angeles',
  'san francisco': 'America/Los_Angeles',
  denver: 'America/Denver',
  phoenix: 'America/Phoenix',
  dallas: 'America/Chicago',
  houston: 'America/Chicago',
  miami: 'America/New_York',
  boston: 'America/New_York',
  washington: 'America/New_York',
  philadelphia: 'America/New_York',
  atlanta: 'America/New_York',
  detroit: 'America/Detroit',
  cairo: 'Africa/Cairo',
  lagos: 'Africa/Lagos',
  nairobi: 'Africa/Nairobi',
  johannesburg: 'Africa/Johannesburg',
  lisbon: 'Europe/Lisbon',
  dublin: 'Europe/Dublin',
  tehran: 'Asia/Tehran',
  baku: 'Asia/Baku',
  tbilisi: 'Asia/Tbilisi',
  // Turkish names
  londra: 'Europe/London',
  'yeni york': 'America/New_York',
  moskova: 'Europe/Moscow',
  atina: 'Europe/Athens',
  roma: 'Europe/Rome',
  viyana: 'Europe/Vienna',
  bruksel: 'Europe/Brussels',
  lizbon: 'Europe/Lisbon',
  varsova: 'Europe/Warsaw',
  prag: 'Europe/Prague',
  budapeste: 'Europe/Budapest',
  bukres: 'Europe/Bucharest',
  kopenhag: 'Europe/Copenhagen',
  stokholm: 'Europe/Stockholm',
  zurih: 'Europe/Zurich',
  pekin: 'Asia/Shanghai',
  sangay: 'Asia/Shanghai',
  seul: 'Asia/Seoul',
  kahire: 'Africa/Cairo',
  tahran: 'Asia/Tehran',
  tiflis: 'Asia/Tbilisi',
  kudus: 'Asia/Jerusalem',
  // Japanese names
  東京: 'Asia/Tokyo',
  大阪: 'Asia/Tokyo',
  ロンドン: 'Europe/London',
  パリ: 'Europe/Paris',
  ニューヨーク: 'America/New_York',
  イスタンブール: 'Europe/Istanbul',
  ソウル: 'Asia/Seoul',
  北京: 'Asia/Shanghai',
  // Zone abbreviations
  est: 'America/New_York',
  edt: 'America/New_York',
  cst: 'America/Chicago',
  cdt: 'America/Chicago',
  mst: 'America/Denver',
  mdt: 'America/Denver',
  pst: 'America/Los_Angeles',
  pdt: 'America/Los_Angeles',
  cet: 'Europe/Paris',
  cest: 'Europe/Paris',
  eet: 'Europe/Athens',
  ist: 'Asia/Kolkata',
  jst: 'Asia/Tokyo',
  kst: 'Asia/Seoul',
  sgt: 'Asia/Singapore',
  aest: 'Australia/Sydney',
  nzst: 'Pacific/Auckland',
  trt: 'Europe/Istanbul',
}

const ABBREVIATIONS = new Set([
  'gmt',
  'utc',
  'nyc',
  'la',
  'est',
  'edt',
  'cst',
  'cdt',
  'mst',
  'mdt',
  'pst',
  'pdt',
  'cet',
  'cest',
  'eet',
  'ist',
  'jst',
  'kst',
  'sgt',
  'aest',
  'nzst',
  'trt',
])

/** Lower-case, diacritic-free form used for every comparison. */
export function fold(text: string): string {
  return foldDiacritics(text)
}

/** Stable id of a city (see {@link City.id}). */
export function cityKey(c: { name: string; tz: string; code?: string }): string {
  return c.code ? `${c.code}|${c.name}` : `${c.tz}|${c.name}`
}

function titleCase(s: string): string {
  return s.replace(/(^|\s)(\S)/g, (_m, a: string, b: string) => a + b.toUpperCase())
}

function supportedZones(): string[] {
  try {
    return (Intl as unknown as { supportedValuesOf(k: string): string[] }).supportedValuesOf(
      'timeZone'
    )
  } catch {
    return []
  }
}

/**
 * Fallback catalog: the alias table plus one entry per IANA zone city
 * (`America/Argentina/Buenos_Aires` → "Buenos Aires"). `Etc/*` zones are skipped.
 */
export function builtinCities(zones: string[] = supportedZones()): City[] {
  const out: City[] = []
  const seen = new Set<string>()
  const add = (name: string, tz: string): void => {
    const key = `${fold(name)}|${tz}`
    if (seen.has(key)) return
    seen.add(key)
    out.push({ id: cityKey({ name, tz }), name, tz, source: 'builtin' })
  }
  for (const [alias, tz] of Object.entries(CITY_TO_TZ)) {
    add(ABBREVIATIONS.has(alias) ? alias.toUpperCase() : titleCase(alias), tz)
  }
  for (const tz of zones) {
    if (!tz.includes('/') || tz.startsWith('Etc/')) continue
    add((tz.split('/').pop() ?? tz).replace(/_/g, ' '), tz)
  }
  return out
}

export interface CityMatch {
  city: City
  /** `[start, end)` in the original text (without the suffix). */
  start: number
  end: number
  /** Turkish case suffix after an apostrophe (`İstanbul'dan` → `dan`), lower-cased. */
  suffix: string
}

const WORD_CHAR = /[\p{L}\p{N}]/u
const ASCII_WORD = /[a-z0-9]/

function isBoundary(ch: string | undefined, cjk: boolean): boolean {
  if (ch === undefined) return true
  // CJK names have no spaces around them; only block Latin letters/digits there.
  return cjk ? !ASCII_WORD.test(ch) : !WORD_CHAR.test(ch)
}

/** Searchable, ranked city catalog (GWeather or fallback). */
export class CityIndex {
  readonly all: City[]
  private readonly byName = new Map<string, City[]>()
  private readonly byId = new Map<string, City>()
  private readonly rank = new Map<City, number>()

  constructor(cities: City[], preferred: Set<string> = new Set()) {
    const seen = new Set<string>()
    const kept: City[] = []
    // GWeather/real cities win over built-in duplicates of the same name and zone.
    const ordered = [
      ...cities.filter((c) => c.source !== 'builtin'),
      ...cities.filter((c) => c.source === 'builtin'),
    ]
    for (const c of ordered) {
      const key = `${fold(c.name)}|${c.tz}`
      if (c.source === 'builtin' && seen.has(key)) continue
      seen.add(key)
      kept.push(c)
    }
    this.all = kept
    kept.forEach((c, i) => {
      const folded = fold(c.name)
      const pref = preferred.has(c.id) ? 0 : CITY_TO_TZ[folded] === c.tz ? 1 : 2
      this.rank.set(c, pref * 1e6 + i)
      if (!this.byId.has(c.id)) this.byId.set(c.id, c)
      const list = this.byName.get(folded)
      if (list) list.push(c)
      else this.byName.set(folded, [c])
    })
    for (const list of this.byName.values()) list.sort((a, b) => this.rankOf(a) - this.rankOf(b))
  }

  private rankOf(c: City): number {
    return this.rank.get(c) ?? Number.MAX_SAFE_INTEGER
  }

  get(id: string): City | undefined {
    return this.byId.get(id)
  }

  /** Cities whose name matches `query`: exact, prefix, word prefix, then substring. */
  search(query: string, limit = 20): City[] {
    const q = fold(query.trim())
    if (!q) return []
    const scored: Array<{ c: City; s: number }> = []
    // With a real catalog, aliases only help text matching; they are not offered as results.
    const real = this.all.some((c) => c.source !== 'builtin')
    for (const [name, list] of this.byName) {
      let tier: number
      if (name === q) tier = 0
      else if (name.startsWith(q)) tier = 1
      else if (name.includes(` ${q}`) || name.includes(`-${q}`)) tier = 2
      else if (name.includes(q)) tier = 3
      else continue
      for (const c of list) {
        if (real && c.source === 'builtin') continue
        scored.push({ c, s: tier * 1e8 + this.rankOf(c) })
      }
    }
    scored.sort((a, b) => a.s - b.s)
    return scored.slice(0, limit).map((x) => x.c)
  }

  /** Best city named exactly `name` (folded). */
  exact(name: string): City | undefined {
    return this.byName.get(fold(name.trim()))?.[0]
  }

  /** Non-overlapping city mentions in `text`, left to right; longer names win. */
  findInText(text: string): CityMatch[] {
    const folded = fold(text)
    const hits: CityMatch[] = []
    for (const [name, list] of this.byName) {
      if (name.length < 2) continue
      const cjk = !/[a-z]/.test(name)
      let from = 0
      for (;;) {
        const at = folded.indexOf(name, from)
        if (at < 0) break
        from = at + 1
        const end = at + name.length
        if (!isBoundary(folded[at - 1], cjk)) continue
        let suffix = ''
        let after = end
        if (folded[end] === "'") {
          const m = /^'([a-z]+)/.exec(folded.slice(end))
          if (m) {
            suffix = m[1]
            after = end + m[0].length
          }
        }
        if (!isBoundary(folded[after], cjk)) continue
        hits.push({ city: list[0], start: at, end, suffix })
      }
    }
    hits.sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start)
    const taken: CityMatch[] = []
    for (const h of hits) {
      if (taken.some((t) => h.start < t.end && t.start < h.end)) continue
      taken.push(h)
    }
    return taken.sort((a, b) => a.start - b.start)
  }
}
