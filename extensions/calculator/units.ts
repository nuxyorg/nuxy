// cspell:words centilitre centilitres centimetre centimetres degc degf floz gibibyte gibibytes kibibyte kibibytes kilometre kilometres mebibyte mebibytes millilitre millilitres millimetre millimetres notgoodextensions sqcm sqft sqkm sqmi
/**
 * Inline unit conversion for the calculator provider: "100 km to mi",
 * "-40 c in f", "1,5 kg -> lb". A target unit is required, so queries such as
 * "5m tea" (a reminder) or "100 km" are left to other providers.
 *
 * Ported from the React-era converter extension (notgoodextensions/converter/units.ts),
 * pure logic only, with these fixes: "ms" was both metres per second and
 * milliseconds (so "500 ms to s" failed); "1,000" parsed as 1; negative values
 * were rejected.
 */

export type UnitCategory =
  | 'length'
  | 'weight'
  | 'temperature'
  | 'area'
  | 'volume'
  | 'speed'
  | 'time'
  | 'data'

export interface UnitDef {
  /** Shown in results, e.g. `°C`, `km/h`. */
  symbol: string
  /** Other accepted spellings (matched case-insensitively). */
  aliases: string[]
  /** Linear units: value × factor = base unit. */
  factor?: number
  /** Non-linear units (temperature): to and from the base unit. */
  toBase?: (v: number) => number
  fromBase?: (v: number) => number
}

export interface CategoryDef {
  base: string
  units: Record<string, UnitDef>
}

const lin = (symbol: string, factor: number, aliases: string[] = []): UnitDef => ({
  symbol,
  factor,
  aliases,
})

export const UNIT_CATEGORIES: Record<UnitCategory, CategoryDef> = {
  length: {
    base: 'm',
    units: {
      m: lin('m', 1, ['meter', 'meters', 'metre', 'metres']),
      km: lin('km', 1000, ['kilometer', 'kilometers', 'kilometre', 'kilometres']),
      cm: lin('cm', 0.01, ['centimeter', 'centimeters', 'centimetre', 'centimetres']),
      mm: lin('mm', 0.001, ['millimeter', 'millimeters', 'millimetre', 'millimetres']),
      mi: lin('mi', 1609.344, ['mile', 'miles']),
      ft: lin('ft', 0.3048, ['foot', 'feet']),
      in: lin('in', 0.0254, ['inch', 'inches']),
      yd: lin('yd', 0.9144, ['yard', 'yards']),
    },
  },
  weight: {
    base: 'g',
    units: {
      g: lin('g', 1, ['gram', 'grams']),
      kg: lin('kg', 1000, ['kilogram', 'kilograms']),
      mg: lin('mg', 0.001, ['milligram', 'milligrams']),
      lb: lin('lb', 453.59237, ['pound', 'pounds', 'lbs']),
      oz: lin('oz', 28.349523125, ['ounce', 'ounces']),
    },
  },
  temperature: {
    base: 'c',
    units: {
      c: {
        symbol: '°C',
        aliases: ['celsius', 'deg c', 'degc'],
        toBase: (v) => v,
        fromBase: (v) => v,
      },
      f: {
        symbol: '°F',
        aliases: ['fahrenheit', 'deg f', 'degf'],
        toBase: (v) => ((v - 32) * 5) / 9,
        fromBase: (v) => (v * 9) / 5 + 32,
      },
      k: {
        symbol: 'K',
        aliases: ['kelvin', '°k'],
        toBase: (v) => v - 273.15,
        fromBase: (v) => v + 273.15,
      },
    },
  },
  area: {
    base: 'm2',
    units: {
      m2: lin('m²', 1, [
        'sqm',
        'sq m',
        'square meter',
        'square meters',
        'square metre',
        'square metres',
      ]),
      km2: lin('km²', 1e6, ['sqkm', 'sq km', 'square kilometer', 'square kilometers']),
      cm2: lin('cm²', 1e-4, ['sqcm', 'sq cm', 'square centimeter', 'square centimeters']),
      ft2: lin('ft²', 0.09290304, ['sqft', 'sq ft', 'square foot', 'square feet']),
      mi2: lin('mi²', 2589988.110336, ['sqmi', 'sq mi', 'square mile', 'square miles']),
      acre: lin('ac', 4046.8564224, ['acres']),
    },
  },
  volume: {
    base: 'l',
    units: {
      l: lin('L', 1, ['liter', 'liters', 'litre', 'litres']),
      ml: lin('mL', 0.001, ['milliliter', 'milliliters', 'millilitre', 'millilitres']),
      cl: lin('cL', 0.01, ['centiliter', 'centiliters', 'centilitre', 'centilitres']),
      gal: lin('gal', 3.785411784, ['gallon', 'gallons', 'us gal', 'us gallon']),
      floz: lin('fl oz', 0.0295735295625, ['oz fl', 'fluid ounce', 'fluid ounces']),
      pt: lin('pt', 0.473176473, ['pint', 'pints']),
    },
  },
  speed: {
    base: 'mps',
    units: {
      mps: lin('m/s', 1, ['meters per second', 'metres per second']),
      kph: lin('km/h', 1 / 3.6, ['kmh', 'kilometers per hour', 'kilometres per hour']),
      mph: lin('mph', 0.44704, ['mi/h', 'miles per hour']),
      knot: lin('kn', 0.514444, ['kt', 'knots', 'nautical miles per hour']),
    },
  },
  time: {
    base: 's',
    units: {
      s: lin('s', 1, ['sec', 'secs', 'second', 'seconds']),
      ms: lin('ms', 0.001, ['millisecond', 'milliseconds']),
      min: lin('min', 60, ['mins', 'minute', 'minutes']),
      h: lin('h', 3600, ['hr', 'hrs', 'hour', 'hours']),
      day: lin('day', 86400, ['days', 'd']),
      week: lin('wk', 604800, ['wks', 'weeks']),
    },
  },
  data: {
    base: 'b',
    units: {
      b: lin('B', 1, ['byte', 'bytes']),
      kb: lin('kB', 1e3, ['kilobyte', 'kilobytes']),
      mb: lin('MB', 1e6, ['megabyte', 'megabytes']),
      gb: lin('GB', 1e9, ['gigabyte', 'gigabytes']),
      tb: lin('TB', 1e12, ['terabyte', 'terabytes']),
      kib: lin('KiB', 1024, ['kibibyte', 'kibibytes']),
      mib: lin('MiB', 1024 ** 2, ['mebibyte', 'mebibytes']),
      gib: lin('GiB', 1024 ** 3, ['gibibyte', 'gibibytes']),
    },
  },
}

export interface UnitRef {
  category: UnitCategory
  key: string
  symbol: string
}

const normalize = (name: string): string => name.trim().toLowerCase().replace(/\s+/g, ' ')

/** Every key, symbol and alias (normalized) → its unit. Aliases are unique (see tests). */
const LOOKUP = new Map<string, UnitRef>()
for (const [category, def] of Object.entries(UNIT_CATEGORIES) as [UnitCategory, CategoryDef][]) {
  for (const [key, unit] of Object.entries(def.units)) {
    const ref: UnitRef = { category, key, symbol: unit.symbol }
    for (const name of [key, unit.symbol, ...unit.aliases]) LOOKUP.set(normalize(name), ref)
  }
}

export function lookupUnit(name: string): UnitRef | null {
  return LOOKUP.get(normalize(name)) ?? null
}

// A comma before exactly three digits is a thousands separator ("1,000"),
// otherwise a decimal comma ("1,5").
const THOUSANDS = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d+)?`
const DECIMAL = String.raw`\d+(?:[.,]\d+)?|\.\d+`
/** An unsigned number in either decimal style; shared with currency.ts. */
export const NUMBER = String.raw`${THOUSANDS}|${DECIMAL}`
const QUERY = new RegExp(
  String.raw`^\s*(-?(?:${NUMBER}))\s*(.+?)(?:\s+(?:to|in|into)\s+|\s*(?:->|→)\s*)(.+?)\s*$`,
  'i'
)

/** Reads a number matched by `NUMBER` (optionally signed). */
export function parseNumber(raw: string): number {
  return Number(
    new RegExp(`^-?(?:${THOUSANDS})$`).test(raw) ? raw.replace(/,/g, '') : raw.replace(',', '.')
  )
}

export interface Conversion {
  value: number
  from: UnitRef
  to: UnitRef
}

/** "<value> <unit> to|in|into|->|→ <unit>" within one category, else null. */
export function parseConversion(text: string): Conversion | null {
  const m = QUERY.exec(text)
  if (!m) return null
  const value = parseNumber(m[1])
  if (!Number.isFinite(value)) return null
  const from = lookupUnit(m[2])
  const to = lookupUnit(m[3])
  if (!from || !to || from.category !== to.category) return null
  return { value, from, to }
}

function unitDef(ref: UnitRef): UnitDef {
  return UNIT_CATEGORIES[ref.category].units[ref.key]
}

export function convertUnits(value: number, from: UnitRef, to: UnitRef): number {
  const f = unitDef(from)
  const t = unitDef(to)
  const base = f.factor !== undefined ? value * f.factor : f.toBase!(value)
  return t.factor !== undefined ? base / t.factor : t.fromBase!(base)
}

/** 10 significant digits, without floating-point noise or trailing zeros. */
export function formatNumber(n: number): string {
  return String(Number(n.toPrecision(10)))
}
