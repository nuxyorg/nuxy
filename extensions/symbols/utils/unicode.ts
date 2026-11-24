/** The identify tables of data/unicode.ts, each parsed on first use. */
export interface UnicodeSource {
  NAMES: string
  RANGES: string
  BLOCKS: string
  SCRIPTS: string
  CONFUSABLES: string
  ENTITIES: string
}

export interface UnicodeTables {
  /** Unicode name, `null` when unnamed or left out of the table. */
  name(cp: number): string | null
  block(cp: number): string | null
  script(cp: number): string
  /** The ASCII character this one is confusable with. */
  looksLike(cp: number): string | null
  /** Preferred HTML entity name for the exact text (`check` for ✓). */
  entityFor(text: string): string | null
  resolveEntity(name: string): string | undefined
}

interface Range {
  start: number
  end: number
  label: string
}

const L = [
  'G',
  'GG',
  'N',
  'D',
  'DD',
  'R',
  'M',
  'B',
  'BB',
  'S',
  'SS',
  '',
  'J',
  'JJ',
  'C',
  'K',
  'T',
  'P',
  'H',
]
const V = [
  'A',
  'AE',
  'YA',
  'YAE',
  'EO',
  'E',
  'YEO',
  'YE',
  'O',
  'WA',
  'WAE',
  'OE',
  'YO',
  'U',
  'WEO',
  'WE',
  'WI',
  'YU',
  'EU',
  'YI',
  'I',
]
const T = [
  '',
  'G',
  'GG',
  'GS',
  'N',
  'NJ',
  'NH',
  'D',
  'L',
  'LG',
  'LM',
  'LB',
  'LS',
  'LT',
  'LP',
  'LH',
  'M',
  'B',
  'BS',
  'S',
  'SS',
  'NG',
  'J',
  'C',
  'K',
  'T',
  'P',
  'H',
]

function hangulName(cp: number): string {
  const s = cp - 0xac00
  return `HANGUL SYLLABLE ${L[Math.floor(s / 588)]}${V[Math.floor((s % 588) / 28)]}${T[s % 28]}`
}

const hex = (cp: number) => cp.toString(16).toUpperCase().padStart(4, '0')

function lazy<T>(make: () => T): () => T {
  let value: T | undefined
  return () => (value ??= make())
}

function parseRanges(text: string): Range[] {
  return text
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [s, e, ...label] = line.split(',')
      return { start: parseInt(s, 16), end: parseInt(e, 16), label: label.join(',') }
    })
}

function findRange(ranges: Range[], cp: number): Range | null {
  let lo = 0
  let hi = ranges.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const r = ranges[mid]
    if (cp < r.start) hi = mid - 1
    else if (cp > r.end) lo = mid + 1
    else return r
  }
  return null
}

/** Decodes the front-coded name lines written by scripts/build-data.mjs. */
function parseNames(text: string): Map<number, string> {
  const names = new Map<number, string>()
  let cp = -1
  let prev = ''
  for (const line of text.split('\n')) {
    const a = line.indexOf(',')
    const b = line.indexOf(',', a + 1)
    cp += 1 + (a > 0 ? parseInt(line.slice(0, a), 36) : 0)
    prev = prev.slice(0, parseInt(line.slice(a + 1, b), 36)) + line.slice(b + 1)
    names.set(cp, prev)
  }
  return names
}

function compileScripts(list: string): Array<[string, RegExp]> {
  const out: Array<[string, RegExp]> = []
  for (const name of ['Common', 'Inherited', ...list.split(',')]) {
    try {
      out.push([name, new RegExp(`\\p{Script=${name}}`, 'u')])
    } catch {
      // A script newer than this JavaScript engine's Unicode version.
    }
  }
  return out
}

function preferredEntity(a: string, b: string): number {
  const lowerA = a === a.toLowerCase() ? 0 : 1
  const lowerB = b === b.toLowerCase() ? 0 : 1
  return a.length - b.length || lowerA - lowerB || (a < b ? -1 : 1)
}

export function createUnicodeTables(src: UnicodeSource): UnicodeTables {
  const names = lazy(() => parseNames(src.NAMES))
  const ranges = lazy(() => parseRanges(src.RANGES))
  const blocks = lazy(() => parseRanges(src.BLOCKS))
  const scripts = lazy(() => compileScripts(src.SCRIPTS))
  const confusables = lazy(
    () =>
      new Map(
        src.CONFUSABLES.split('\n')
          .filter(Boolean)
          .map((line) => [parseInt(line.slice(0, line.indexOf(' ')), 16), line.slice(-1)])
      )
  )
  const entities = lazy(() => {
    const byName = new Map(Object.entries(JSON.parse(src.ENTITIES) as Record<string, string>))
    const byText = new Map<string, string>()
    for (const [name, text] of byName) {
      const current = byText.get(text)
      if (!current || preferredEntity(name, current) < 0) byText.set(text, name)
    }
    return { byName, byText }
  })

  return {
    name(cp) {
      const known = names().get(cp)
      if (known) return known
      const r = findRange(ranges(), cp)
      if (!r) return null
      return r.label === 'HANGUL SYLLABLE' ? hangulName(cp) : `${r.label}${hex(cp)}`
    },
    block(cp) {
      return findRange(blocks(), cp)?.label ?? null
    },
    script(cp) {
      const ch = String.fromCodePoint(cp)
      return scripts().find(([, re]) => re.test(ch))?.[0] ?? 'Unknown'
    },
    looksLike(cp) {
      return confusables().get(cp) ?? null
    },
    entityFor(text) {
      return entities().byText.get(text) ?? null
    },
    resolveEntity(name) {
      return entities().byName.get(name)
    },
  }
}
