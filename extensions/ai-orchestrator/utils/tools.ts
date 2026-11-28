/* cspell:disable -- Turkish/English routing vocabulary and fixtures. */
/**
 * The tools the model can pick, and how each pick becomes omnibar text.
 *
 * The model never acts on its own: it only chooses a tool and fills its
 * arguments. `buildQuery` turns that choice into a query in the grammar the
 * target provider already understands (calculator, weather, world clock,
 * reminders, calendar). The shell puts the query in the omnibar, the provider
 * shows its result, and the user confirms with Enter.
 */
import type { ToolDef, ToolName } from '../types.ts'

const MAX_QUERY_LENGTH = 200
/** `2^n` is spelled out as `2*2*…`, the calculator has no power operator. */
const MAX_EXPONENT = 12

const str = (description: string) => ({ type: 'string', description })

export const TOOLS: ToolDef[] = [
  {
    type: 'function',
    function: {
      name: 'calculate',
      description:
        'Arithmetic: sums, products, divisions, percentages, splitting a bill, totals of prices.',
      parameters: {
        type: 'object',
        properties: {
          expression: str(
            'Plain expression with digits, + - * / and parentheses, e.g. "(15+27)*3" or "1250*18/100".'
          ),
        },
        required: ['expression'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'convert',
      description:
        'Convert a value between units (length, weight, temperature, volume) or currencies.',
      parameters: {
        type: 'object',
        properties: {
          value: { type: 'number', description: 'The amount to convert.' },
          from: str(
            'Source unit or currency in English or as a symbol, e.g. "miles", "kg", "usd".'
          ),
          to: str('Target unit or currency in English or as a symbol, e.g. "km", "lb", "try".'),
        },
        required: ['value', 'from', 'to'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'weather',
      description: 'Weather, temperature, rain or snow, or whether it is hot or cold somewhere.',
      parameters: {
        type: 'object',
        properties: {
          location: str('City or place name only, e.g. "Ankara". Omit for the current location.'),
          day: str('"today", "tomorrow" or a weekday name. Omit for today.'),
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'world_time',
      description:
        'Current time in a city, or convert a time between cities. With no city: local time.',
      parameters: {
        type: 'object',
        properties: {
          city: str('City whose time is asked, or the target city of a conversion.'),
          time: str('Only for conversions: the time to convert, e.g. "15:00" or "3pm".'),
          from: str('Only for conversions: the city the given time belongs to.'),
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'reminder',
      description: 'Remind the user of something at a time or after a delay.',
      parameters: {
        type: 'object',
        properties: {
          text: str('What to remind, in the user\'s language, e.g. "annemi ara".'),
          when: str(
            'When, as the user said it, e.g. "10dk", "in 30 min", "yarın 9:00", "her gün 8:00".'
          ),
        },
        required: ['text', 'when'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'calendar_event',
      description: 'Add an event or appointment to the calendar.',
      parameters: {
        type: 'object',
        properties: {
          title: str('Event title in the user\'s language, e.g. "dişçi".'),
          when: str(
            'Date and time as the user said it, e.g. "yarın 14:00", "12 kasım", "friday 3pm".'
          ),
        },
        required: ['title', 'when'],
      },
    },
  },
]

const TOOL_NAMES = new Set<string>(TOOLS.map((t) => t.function.name))

export function isToolName(name: string): name is ToolName {
  return TOOL_NAMES.has(name)
}

/** Trims, drops quotes, collapses whitespace and caps the length. */
function clean(value: unknown): string {
  if (typeof value !== 'string' && typeof value !== 'number') return ''
  return String(value)
    .replace(/["“”`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_QUERY_LENGTH)
}

/** Words a model puts in `location` when the user named no place: the default location is meant. */
const NO_PLACE = new Set([
  'outside',
  'out',
  'here',
  'local',
  'current location',
  'my location',
  'dışarı',
  'dışarısı',
  'burası',
  'burada',
])

/** `Antalya'da` → `Antalya`; the weather and clock parsers want the bare name. */
function placeName(value: unknown): string {
  const name = clean(value).replace(/['’][a-zçğıöşü]+$/i, '')
  return NO_PLACE.has(name.toLocaleLowerCase('tr')) ? '' : name
}

function expandPowers(expr: string): string | null {
  let failed = false
  const out = expr.replace(
    /(\d+(?:\.\d+)?)(?:\^|\*\*)(\d+(?:\.\d+)?)/g,
    (_m, base: string, exp: string) => {
      const n = Number(exp)
      if (!Number.isInteger(n) || n < 1 || n > MAX_EXPONENT) {
        failed = true
        return ''
      }
      return `(${Array.from({ length: n }, () => base).join('*')})`
    }
  )
  return failed ? null : out
}

/**
 * Rewrites an expression into the calculator's grammar (`+ - * / ( )`,
 * decimals with a dot). Returns null when that is not possible.
 */
export function normalizeExpression(input: unknown): string | null {
  let expr = clean(input)
    .replace(/[×xX·]/g, '*')
    .replace(/÷/g, '/')
    .replace(/[−–]/g, '-')
    .replace(/[=?]+$/, '')
    .replace(/\s+/g, '')
  if (!expr) return null
  expr = expr.replace(/(\d),(\d)/g, '$1.$2')
  expr = expr.replace(/(\d+(?:\.\d+)?)%/g, '($1/100)')
  const expanded = expandPowers(expr)
  if (expanded === null) return null
  expr = expanded
  if (!/^[0-9+\-*/().]+$/.test(expr) || !/\d/.test(expr)) return null
  if (/\d+\.\d+\./.test(expr)) return null
  return expr
}

/** Turkish and common spellings → the calculator's English unit / currency names. */
const UNIT_ALIASES: Record<string, string> = {
  santigrat: 'c',
  celsius: 'c',
  'derece celsius': 'c',
  fahrenhayt: 'f',
  fahrenheit: 'f',
  kilo: 'kg',
  kilogram: 'kg',
  gram: 'g',
  ons: 'oz',
  pound: 'lb',
  libre: 'lb',
  mil: 'mi',
  kilometre: 'km',
  metre: 'm',
  santimetre: 'cm',
  milimetre: 'mm',
  litre: 'l',
  galon: 'gal',
  saat: 'h',
  dakika: 'min',
  saniye: 's',
  tl: 'try',
  lira: 'try',
  'türk lirası': 'try',
  dolar: 'usd',
  avro: 'eur',
  sterlin: 'gbp',
}

export function normalizeUnit(value: unknown): string {
  const unit = clean(value).toLowerCase()
  return UNIT_ALIASES[unit] ?? unit
}

function parseNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  const text = clean(value).replace(/(\d),(\d)/g, '$1.$2')
  if (!/^-?\d+(\.\d+)?$/.test(text)) return null
  return Number(text)
}

/** Day words → what the weather parser reads; '' means today. Unknown words are dropped. */
const DAYS: Record<string, string> = {
  today: '',
  tonight: '',
  now: '',
  bugün: '',
  'bu akşam': '',
  'bu gece': '',
  tomorrow: 'yarın',
  yarın: 'yarın',
  monday: 'pazartesi',
  tuesday: 'salı',
  wednesday: 'çarşamba',
  thursday: 'perşembe',
  friday: 'cuma',
  saturday: 'cumartesi',
  sunday: 'pazar',
  pazartesi: 'pazartesi',
  salı: 'salı',
  çarşamba: 'çarşamba',
  perşembe: 'perşembe',
  cuma: 'cuma',
  cumartesi: 'cumartesi',
  pazar: 'pazar',
}

function join(...parts: string[]): string {
  return parts.filter(Boolean).join(' ').slice(0, MAX_QUERY_LENGTH)
}

/**
 * Turns a tool call into omnibar text for the target provider, or null when
 * the arguments are unusable (the caller then treats it as "no tool").
 */
export function buildQuery(name: string, rawArgs: unknown): string | null {
  if (!rawArgs || typeof rawArgs !== 'object' || Array.isArray(rawArgs)) return null
  const args = rawArgs as Record<string, unknown>
  switch (name) {
    case 'calculate':
      return normalizeExpression(args.expression)
    case 'convert': {
      const value = parseNumber(args.value)
      const from = normalizeUnit(args.from)
      const to = normalizeUnit(args.to)
      if (value === null || !from || !to) return null
      return `${value} ${from} to ${to}`
    }
    case 'weather': {
      const day = DAYS[clean(args.day).toLowerCase()] ?? ''
      return join('hava', placeName(args.location), day)
    }
    case 'world_time': {
      const city = placeName(args.city)
      const time = clean(args.time)
      if (!time) return join('saat', city)
      if (!city) return null
      return join(time, placeName(args.from), '→', city)
    }
    case 'reminder': {
      const text = clean(args.text)
      const when = clean(args.when)
      if (!text || !when) return null
      return join('hatırlat', when, text)
    }
    case 'calendar_event': {
      const title = clean(args.title)
      const when = clean(args.when)
      if (!title || !when) return null
      return join(when, title)
    }
    default:
      return null
  }
}
