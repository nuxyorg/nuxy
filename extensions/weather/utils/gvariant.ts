// cspell:words gsettings objectpath ssba
/**
 * Minimal GVariant text-format reader/writer for `org.gnome.Weather locations`
 * (type `av`; each element `(uint32 2, <(ssba(dd)a(dd))>)` — name, station code,
 * is-city, location coordinates, parent-city coordinates, all in radians).
 */
import type { WeatherLocation } from '../types.ts'
import { locationId } from './format.ts'

export type GValue = string | number | boolean | GValue[] | { variant: GValue }

export const radToDeg = (rad: number): number => (rad * 180) / Math.PI
export const degToRad = (deg: number): number => (deg * Math.PI) / 180

const TYPE_KEYWORDS = new Set([
  'boolean',
  'byte',
  'int16',
  'uint16',
  'int32',
  'uint32',
  'int64',
  'uint64',
  'handle',
  'double',
  'string',
  'objectpath',
  'signature',
])

class Parser {
  private i = 0
  /** Raw source text of each element of the outermost array. */
  readonly spans: string[] = []
  private depth = 0
  constructor(private readonly s: string) {}

  parse(): GValue {
    const v = this.value()
    this.ws()
    if (this.i !== this.s.length) throw new Error(`Unexpected trailing text at ${this.i}`)
    return v
  }

  private ws(): void {
    while (this.i < this.s.length && /\s/.test(this.s[this.i])) this.i++
  }

  private expect(ch: string): void {
    this.ws()
    if (this.s[this.i] !== ch) throw new Error(`Expected "${ch}" at ${this.i}`)
    this.i++
  }

  private value(): GValue {
    this.ws()
    const ch = this.s[this.i]
    if (ch === undefined) throw new Error('Unexpected end of input')
    if (ch === '@') {
      // Type annotation (`@a(dd) []`): skip up to the next whitespace.
      while (this.i < this.s.length && !/\s/.test(this.s[this.i])) this.i++
      return this.value()
    }
    if (ch === '[') return this.list('[', ']')
    if (ch === '(') return this.list('(', ')')
    if (ch === '<') {
      this.i++
      const inner = this.value()
      this.expect('>')
      return { variant: inner }
    }
    if (ch === "'" || ch === '"') return this.string(ch)
    const word = /^[A-Za-z_][\w]*/.exec(this.s.slice(this.i))?.[0]
    if (word) {
      this.i += word.length
      if (word === 'true') return true
      if (word === 'false') return false
      if (TYPE_KEYWORDS.has(word)) return this.value()
      throw new Error(`Unknown word "${word}"`)
    }
    const num = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/.exec(this.s.slice(this.i))?.[0]
    if (num) {
      this.i += num.length
      return Number(num)
    }
    throw new Error(`Unexpected "${ch}" at ${this.i}`)
  }

  private list(open: string, close: string): GValue[] {
    this.expect(open)
    const out: GValue[] = []
    this.ws()
    if (this.s[this.i] === close) {
      this.i++
      return out
    }
    this.depth++
    for (;;) {
      this.ws()
      const start = this.i
      out.push(this.value())
      if (this.depth === 1 && open === '[') this.spans.push(this.s.slice(start, this.i))
      this.ws()
      const ch = this.s[this.i]
      if (ch === ',') {
        this.i++
        continue
      }
      if (ch === close) {
        this.i++
        this.depth--
        return out
      }
      throw new Error(`Expected "," or "${close}" at ${this.i}`)
    }
  }

  private string(quote: string): string {
    this.i++
    let out = ''
    while (this.i < this.s.length) {
      const ch = this.s[this.i++]
      if (ch === quote) return out
      if (ch === '\\') {
        const next = this.s[this.i++]
        if (next === undefined) break
        out += next === 'n' ? '\n' : next === 't' ? '\t' : next
      } else {
        out += ch
      }
    }
    throw new Error('Unterminated string')
  }
}

export function parseGVariant(text: string): GValue {
  return new Parser(text.trim()).parse()
}

function unwrap(v: GValue | undefined): GValue | undefined {
  return v && typeof v === 'object' && !Array.isArray(v) ? v.variant : v
}

function firstPair(v: GValue | undefined): [number, number] | null {
  if (!Array.isArray(v) || !Array.isArray(v[0])) return null
  const [lat, lon] = v[0]
  return typeof lat === 'number' && typeof lon === 'number' ? [lat, lon] : null
}

/**
 * Parses `gsettings get org.gnome.Weather locations` output.
 *
 * @returns Locations in order (unusable entries skipped), or `null` when the
 *   text is not a GVariant array (e.g. an error message).
 */
export function parseGnomeLocations(text: string): WeatherLocation[] | null {
  let parsed: GValue
  const parser = new Parser(text.trim())
  try {
    parsed = parser.parse()
  } catch {
    return null
  }
  if (!Array.isArray(parsed)) return null
  const out: WeatherLocation[] = []
  for (const [index, item] of parsed.entries()) {
    const outer = unwrap(item)
    if (!Array.isArray(outer) || outer[0] !== 2) continue
    const inner = unwrap(outer[1])
    if (!Array.isArray(inner) || typeof inner[0] !== 'string') continue
    // A city's own coordinates are the "parent" pair; the first pair is its weather station.
    const coords = firstPair(inner[4]) ?? firstPair(inner[3])
    if (!coords) continue
    const lat = radToDeg(coords[0])
    const lon = radToDeg(coords[1])
    out.push({
      id: locationId(lat, lon),
      name: inner[0],
      lat,
      lon,
      // Keep the element verbatim (minus the `<>` wrapper) so it round-trips exactly.
      variant: stripVariant(parser.spans[index] ?? ''),
    })
  }
  return out
}

function stripVariant(raw: string): string {
  const t = raw.trim()
  return t.startsWith('<') && t.endsWith('>') ? t.slice(1, -1).trim() : t
}

export function quoteGVariantString(s: string): string {
  return `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
}

function serializeNumber(n: number): string {
  return Number.isInteger(n) ? `${n}.0` : String(n)
}

/** GVariant text for one location: its original variant, or a detached city from coordinates. */
export function serializeLocation(loc: WeatherLocation): string {
  if (loc.variant) return loc.variant
  const coords = `[(${serializeNumber(degToRad(loc.lat))}, ${serializeNumber(degToRad(loc.lon))})]`
  return `(uint32 2, <(${quoteGVariantString(loc.name)}, '', false, ${coords}, @a(dd) [])>)`
}

/** Value for `gsettings set org.gnome.Weather locations`. */
export function serializeGnomeLocations(locs: WeatherLocation[]): string {
  if (locs.length === 0) return '@av []'
  return `[${locs.map((l) => `<${serializeLocation(l)}>`).join(', ')}]`
}
