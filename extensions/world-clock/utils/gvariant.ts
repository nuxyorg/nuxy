// cspell:words bynqiuxthdsogvr gsettings objectpath
/**
 * Minimal GVariant text-format parser/serializer (the format `gsettings get`
 * prints and `gsettings set` accepts), enough for `org.gnome.clocks world-clocks`
 * (`aa{sv}` of GWeather location variants).
 *
 * Parsed shapes: arrays → JS arrays, tuples → `{ tuple }`, variants →
 * `{ variant }`, dictionaries → `{ dict: [key, value][] }`, numbers/strings/
 * booleans as-is. Type annotations (`uint32 2`, `@aa{sv} []`) are skipped.
 */
import type { GnomeClockLocation } from '../types.ts'

export type GValue =
  | string
  | number
  | boolean
  | null
  | GValue[]
  | { tuple: GValue[] }
  | { variant: GValue }
  | { dict: Array<[GValue, GValue]> }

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
  constructor(private readonly s: string) {}

  private ws(): void {
    while (this.i < this.s.length && /\s/.test(this.s[this.i])) this.i++
  }

  private fail(msg: string): never {
    throw new Error(`GVariant parse error at ${this.i}: ${msg}`)
  }

  private expect(ch: string): void {
    this.ws()
    if (this.s[this.i] !== ch) this.fail(`expected '${ch}'`)
    this.i++
  }

  /** Skips one type signature after `@`. */
  private skipType(): void {
    const c = this.s[this.i++]
    if (c === 'a' || c === 'm') return this.skipType()
    if (c === '(') {
      while (this.s[this.i] !== ')') {
        if (this.i >= this.s.length) this.fail('unterminated type')
        this.skipType()
      }
      this.i++
      return
    }
    if (c === '{') {
      this.skipType()
      this.skipType()
      if (this.s[this.i++] !== '}') this.fail('bad dict type')
      return
    }
    if (!c || !/[bynqiuxthdsogvr*?]/.test(c)) this.fail('bad type')
  }

  parseAll(): GValue {
    const v = this.value()
    this.ws()
    if (this.i < this.s.length) this.fail('trailing data')
    return v
  }

  value(): GValue {
    this.ws()
    const c = this.s[this.i]
    if (c === undefined) this.fail('unexpected end')
    if (c === '@') {
      this.i++
      this.skipType()
      return this.value()
    }
    if (c === '[') return this.array()
    if (c === '(') return this.tuple()
    if (c === '{') return this.dict()
    if (c === '<') {
      this.i++
      const inner = this.value()
      this.expect('>')
      return { variant: inner }
    }
    if (c === "'" || c === '"') return this.string()
    const word = /^[a-z][a-z0-9]*/.exec(this.s.slice(this.i))?.[0]
    if (word) {
      if (word === 'true' || word === 'false') {
        this.i += word.length
        return word === 'true'
      }
      if (word === 'nothing') {
        this.i += word.length
        return null
      }
      if (word === 'just') {
        this.i += word.length
        return this.value()
      }
      if (TYPE_KEYWORDS.has(word)) {
        this.i += word.length
        return this.value()
      }
      if (word === 'inf' || word === 'nan') {
        this.i += word.length
        return word === 'inf' ? Infinity : NaN
      }
    }
    return this.number()
  }

  private number(): number {
    const m = /^[-+]?(0x[0-9a-fA-F]+|(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?|inf)/.exec(
      this.s.slice(this.i)
    )
    if (!m) this.fail('unexpected token')
    this.i += m[0].length
    const n = Number(m[0].replace(/^\+/, '').replace(/^(-?)inf$/, '$1Infinity'))
    if (Number.isNaN(n)) this.fail('bad number')
    return n
  }

  private string(): string {
    const quote = this.s[this.i++]
    let out = ''
    while (this.i < this.s.length) {
      const c = this.s[this.i++]
      if (c === quote) return out
      if (c !== '\\') {
        out += c
        continue
      }
      const e = this.s[this.i++]
      const simple: Record<string, string> = {
        n: '\n',
        t: '\t',
        r: '\r',
        b: '\b',
        f: '\f',
        v: '\v',
        a: '\x07',
      }
      if (e in simple) out += simple[e]
      else if (e === 'u' || e === 'U') {
        const len = e === 'u' ? 4 : 8
        out += String.fromCodePoint(parseInt(this.s.slice(this.i, this.i + len), 16))
        this.i += len
      } else out += e
    }
    return this.fail('unterminated string')
  }

  private list<T>(close: string, item: () => T): T[] {
    const items: T[] = []
    this.ws()
    if (this.s[this.i] === close) {
      this.i++
      return items
    }
    for (;;) {
      items.push(item())
      this.ws()
      const c = this.s[this.i++]
      if (c === close) return items
      if (c !== ',') this.fail(`expected ',' or '${close}'`)
      this.ws()
      if (this.s[this.i] === close) {
        this.i++
        return items
      }
    }
  }

  private array(): GValue[] {
    this.i++
    return this.list(']', () => this.value())
  }

  private tuple(): { tuple: GValue[] } {
    this.i++
    return { tuple: this.list(')', () => this.value()) }
  }

  private dict(): { dict: Array<[GValue, GValue]> } {
    this.i++
    return {
      dict: this.list('}', () => {
        const k = this.value()
        this.expect(':')
        return [k, this.value()] as [GValue, GValue]
      }),
    }
  }
}

/** Parses GVariant text. Throws on malformed input. */
export function parseGVariant(text: string): GValue {
  return new Parser(text).parseAll()
}

function unwrap(v: GValue | undefined): GValue | undefined {
  while (v && typeof v === 'object' && 'variant' in v) v = v.variant
  return v
}

function tupleItems(v: GValue | undefined): GValue[] | null {
  const u = unwrap(v)
  return u && typeof u === 'object' && 'tuple' in u ? u.tuple : null
}

function firstPair(v: GValue | undefined): [number, number] | null {
  if (!Array.isArray(v) || v.length === 0) return null
  const items = tupleItems(v[0])
  if (!items || typeof items[0] !== 'number' || typeof items[1] !== 'number') return null
  return [items[0], items[1]]
}

/** Decodes one GWeather location variant (`(uint32 version, <(name, code, isCity, coords, parentCoords)>)`). */
function decodeLocation(v: GValue | undefined): GnomeClockLocation | null {
  const outer = tupleItems(v)
  if (!outer || outer.length < 2) return null
  const inner = tupleItems(outer[1])
  if (!inner || inner.length < 5) return null
  const [name, code, isCity, coords, parent] = inner
  if (typeof name !== 'string' || typeof code !== 'string') return null
  return {
    name,
    code,
    isCity: isCity === true,
    coords: firstPair(coords),
    parentCoords: firstPair(parent),
  }
}

/** Reads `org.gnome.clocks world-clocks`; malformed entries are skipped, garbage → `[]`. */
export function parseWorldClocks(text: string): GnomeClockLocation[] {
  if (!text.trim()) return []
  let root: GValue
  try {
    root = parseGVariant(text.trim())
  } catch {
    return []
  }
  if (!Array.isArray(root)) return []
  const out: GnomeClockLocation[] = []
  for (const entry of root) {
    if (!entry || typeof entry !== 'object' || !('dict' in entry)) continue
    const loc = entry.dict.find(([k]) => k === 'location')
    const decoded = loc ? decodeLocation(loc[1]) : null
    if (decoded) out.push(decoded)
  }
  return out
}

function quote(s: string): string {
  return `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
}

function double(n: number): string {
  const s = String(n)
  return /[.eEn]/.test(s) ? s : `${s}.0`
}

function pairs(p: [number, number] | null): string {
  return p ? `[(${double(p[0])}, ${double(p[1])})]` : '@a(dd) []'
}

/** Serializes entries for `gsettings set org.gnome.clocks world-clocks <value>`. */
export function serializeWorldClocks(entries: GnomeClockLocation[]): string {
  if (entries.length === 0) return '@aa{sv} []'
  const items = entries.map(
    (e) =>
      `{'location': <(uint32 2, <(${quote(e.name)}, ${quote(e.code)}, ${e.isCity}, ${pairs(
        e.coords
      )}, ${pairs(e.parentCoords)})>)>}`
  )
  return `[${items.join(', ')}]`
}
