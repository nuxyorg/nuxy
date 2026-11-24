// cspell:words afrika amerikan avro avustralya bahtı brezilya çin dinarı dirhem dolar doları filipin forint forinti frangı grivnası güney hindistan hryvnia ingiliz isveç isviçre japon kaç kanada kore koruna korunası krona krone kronu kuveyt lirası lirasi macar meksika norveç peso pesosu polonya randı reais reali renminbi riyali rublesi rupi rupisi şekel singapur sterlin sterlini suudi tayland türk ukrayna wonu yeni yuanı zelanda zloty zlotisi zł
/**
 * Inline currency conversion for the calculator provider: "100 usd to try",
 * "50€ in dollars", "100 dolar kaç tl", "usd try" (the rate for one unit).
 * Shares the number grammar of units.ts; a target currency is required, so
 * "100 usd" is left to other providers. Rates come from rates.ts.
 */
import { NUMBER, parseNumber } from './units.ts'
import type { RateTable } from './types.ts'

export interface CurrencyDef {
  /** ISO 4217 code. */
  code: string
  /**
   * Symbols that name only this currency. `$` and `¥` are listed once (USD,
   * JPY) and resolved by the locale in `lookupCurrency`.
   */
  symbols: string[]
  /** Names per language; all languages are accepted whatever the UI language. */
  aliases: Record<string, string[]>
}

export const CURRENCIES: CurrencyDef[] = [
  {
    code: 'USD',
    symbols: ['$', 'US$'],
    aliases: {
      en: ['dollar', 'dollars', 'us dollar', 'us dollars', 'buck', 'bucks'],
      tr: ['dolar', 'amerikan doları'],
      ja: ['ドル', '米ドル'],
    },
  },
  {
    code: 'EUR',
    symbols: ['€'],
    aliases: { en: ['euro', 'euros'], tr: ['avro'], ja: ['ユーロ'] },
  },
  {
    code: 'TRY',
    symbols: ['₺'],
    aliases: {
      en: ['lira', 'liras', 'turkish lira', 'turkish liras'],
      tr: ['tl', 'türk lirası', 'türk lirasi'],
      ja: ['リラ', 'トルコリラ'],
    },
  },
  {
    code: 'GBP',
    symbols: ['£'],
    aliases: {
      en: ['pound', 'pounds', 'sterling', 'pound sterling', 'pounds sterling', 'quid'],
      tr: ['sterlin', 'ingiliz sterlini'],
      ja: ['ポンド', '英ポンド'],
    },
  },
  {
    code: 'JPY',
    symbols: ['¥', '￥', 'JP¥'],
    aliases: { en: ['yen'], tr: ['japon yeni'], ja: ['円', '日本円'] },
  },
  {
    code: 'CNY',
    symbols: ['CN¥'],
    aliases: {
      en: ['yuan', 'renminbi', 'rmb', 'chinese yuan'],
      tr: ['çin yuanı'],
      ja: ['人民元', '元'],
    },
  },
  {
    code: 'CHF',
    symbols: [],
    aliases: {
      en: ['franc', 'francs', 'swiss franc', 'swiss francs'],
      tr: ['frank', 'isviçre frangı'],
      ja: ['スイスフラン'],
    },
  },
  {
    code: 'RUB',
    symbols: ['₽'],
    aliases: {
      en: ['ruble', 'rubles', 'rouble', 'roubles'],
      tr: ['rus rublesi'],
      ja: ['ルーブル'],
    },
  },
  {
    code: 'INR',
    symbols: ['₹'],
    aliases: {
      en: ['rupee', 'rupees', 'indian rupee', 'indian rupees'],
      tr: ['rupi', 'hindistan rupisi'],
      ja: ['インドルピー', 'ルピー'],
    },
  },
  {
    code: 'KRW',
    symbols: ['₩'],
    aliases: { en: ['won', 'korean won'], tr: ['kore wonu'], ja: ['ウォン'] },
  },
  {
    code: 'CAD',
    symbols: ['C$', 'CA$'],
    aliases: {
      en: ['canadian dollar', 'canadian dollars'],
      tr: ['kanada doları'],
      ja: ['カナダドル'],
    },
  },
  {
    code: 'AUD',
    symbols: ['A$', 'AU$'],
    aliases: {
      en: ['australian dollar', 'australian dollars'],
      tr: ['avustralya doları'],
      ja: ['豪ドル', 'オーストラリアドル'],
    },
  },
  {
    code: 'BRL',
    symbols: ['R$'],
    aliases: {
      en: ['real', 'reais', 'brazilian real'],
      tr: ['brezilya reali'],
      ja: ['レアル'],
    },
  },
  {
    code: 'MXN',
    symbols: ['MX$'],
    aliases: {
      en: ['peso', 'pesos', 'mexican peso', 'mexican pesos'],
      tr: ['meksika pesosu'],
      ja: ['メキシコペソ'],
    },
  },
  {
    code: 'SEK',
    symbols: [],
    aliases: { en: ['krona', 'swedish krona'], tr: ['isveç kronu'], ja: ['スウェーデンクローナ'] },
  },
  {
    code: 'NOK',
    symbols: [],
    aliases: {
      en: ['norwegian krone'],
      tr: ['norveç kronu'],
      ja: ['ノルウェークローネ'],
    },
  },
  {
    code: 'PLN',
    symbols: ['zł'],
    aliases: { en: ['zloty', 'polish zloty'], tr: ['polonya zlotisi'], ja: ['ズウォティ'] },
  },
  {
    code: 'CZK',
    symbols: ['Kč'],
    aliases: { en: ['koruna', 'czech koruna'], tr: ['çek korunası'], ja: ['チェココルナ'] },
  },
  {
    code: 'HUF',
    symbols: [],
    aliases: { en: ['forint', 'forints'], tr: ['macar forinti'], ja: ['フォリント'] },
  },
  {
    code: 'ILS',
    symbols: ['₪'],
    aliases: { en: ['shekel', 'shekels'], tr: ['şekel'], ja: ['シェケル'] },
  },
  {
    code: 'AED',
    symbols: [],
    aliases: { en: ['dirham', 'dirhams'], tr: ['dirhem'], ja: ['ディルハム'] },
  },
  {
    code: 'SAR',
    symbols: [],
    aliases: { en: ['riyal', 'riyals', 'saudi riyal'], tr: ['suudi riyali'], ja: ['リヤル'] },
  },
  {
    code: 'KWD',
    symbols: [],
    aliases: { en: ['kuwaiti dinar'], tr: ['kuveyt dinarı'], ja: ['クウェートディナール'] },
  },
  {
    code: 'HKD',
    symbols: ['HK$'],
    aliases: { en: ['hong kong dollar'], tr: ['hong kong doları'], ja: ['香港ドル'] },
  },
  {
    code: 'SGD',
    symbols: ['S$'],
    aliases: { en: ['singapore dollar'], tr: ['singapur doları'], ja: ['シンガポールドル'] },
  },
  {
    code: 'NZD',
    symbols: ['NZ$'],
    aliases: { en: ['new zealand dollar'], tr: ['yeni zelanda doları'], ja: ['NZドル'] },
  },
  {
    code: 'ZAR',
    symbols: [],
    aliases: { en: ['rand', 'south african rand'], tr: ['güney afrika randı'], ja: ['ランド'] },
  },
  {
    code: 'THB',
    symbols: ['฿'],
    aliases: { en: ['baht', 'thai baht'], tr: ['tayland bahtı'], ja: ['バーツ'] },
  },
  {
    code: 'PHP',
    symbols: ['₱'],
    aliases: { en: ['philippine peso'], tr: ['filipin pesosu'], ja: ['フィリピンペソ'] },
  },
  {
    code: 'UAH',
    symbols: ['₴'],
    aliases: { en: ['hryvnia'], tr: ['ukrayna grivnası'], ja: ['フリヴニャ'] },
  },
]

const normalize = (name: string): string =>
  name
    .normalize('NFC')
    .trim()
    .toLowerCase()
    .replace(/\u0307/g, '') // "İ".toLowerCase() is "i" + combining dot
    .replace(/\s+/g, ' ')

/** Every code, symbol and alias (normalized) → its ISO code. Unique (see tests). */
const LOOKUP = new Map<string, string>()
for (const c of CURRENCIES) {
  for (const name of [c.code, ...c.symbols, ...Object.values(c.aliases).flat()]) {
    LOOKUP.set(normalize(name), c.code)
  }
}

/** All ISO 4217 codes the runtime knows, accepted when an amount is given ("100 aed to try"). */
const ISO_CODES = new Set<string>([
  ...(Intl.supportedValuesOf?.('currency') ?? []),
  ...CURRENCIES.map((c) => c.code),
])

/** The local dollar for regions whose `$` is not USD. */
const REGION_DOLLAR: Record<string, string> = {
  CA: 'CAD',
  AU: 'AUD',
  NZ: 'NZD',
  SG: 'SGD',
  HK: 'HKD',
  MX: 'MXN',
}

function localeRegion(locale: string): string | undefined {
  try {
    return new Intl.Locale(locale).maximize().region
  } catch {
    return undefined
  }
}

/**
 * The currencies `name` may mean, most likely first, or null. `$` and `¥`
 * depend on the locale region: `$` is the local dollar (then USD), `¥` is JPY
 * in Japan, CNY first in China, and JPY first elsewhere.
 */
export function lookupCurrency(name: string, locale: string): string[] | null {
  const n = normalize(name)
  if (!n) return null
  if (n === '$') {
    const local = REGION_DOLLAR[localeRegion(locale) ?? '']
    return local ? [local, 'USD'] : ['USD']
  }
  if (n === '¥' || n === '￥') {
    const region = localeRegion(locale)
    if (region === 'JP') return ['JPY']
    return region === 'CN' ? ['CNY', 'JPY'] : ['JPY', 'CNY']
  }
  const code = LOOKUP.get(n)
  return code ? [code] : null
}

export interface CurrencyQuery {
  amount: number
  /** Candidate currencies, most likely first (several only for `$` / `¥`). */
  from: string[]
  to: string[]
  /** False for "usd try" (no amount: the rate for one unit). */
  explicit: boolean
}

const CONNECTOR = String.raw`(?:\s+(?:to|in|into|kaç)\s+|\s*(?:->|→)\s*)`
const AMOUNT = String.raw`(${NUMBER})(?:([km])(?![\p{L}\p{N}]))?`
const AMOUNT_FIRST = new RegExp(String.raw`^${AMOUNT}\s*(.+)$`, 'u')
const SYMBOL_FIRST = new RegExp(String.raw`^([^\d\s][^\d]*?)\s*${AMOUNT}\s*(.*)$`, 'u')
const PAIR = new RegExp(String.raw`^(.+?)${CONNECTOR}(.+)$`, 'u')
const LEADING_CONNECTOR = new RegExp(String.raw`^(?:(?:to|in|into|kaç)\s+|(?:->|→)\s*)`, 'u')
const SUFFIX: Record<string, number> = { k: 1e3, m: 1e6 }

function readAmount(raw: string, suffix: string | undefined): number {
  return Number((parseNumber(raw) * (suffix ? SUFFIX[suffix] : 1)).toPrecision(15))
}

function resolve(token: string, locale: string, allowIso: boolean): string[] | null {
  const found = lookupCurrency(token, locale)
  if (found) return found
  const code = token.trim().toUpperCase()
  return allowIso && /^[A-Z]{3}$/.test(code) && ISO_CODES.has(code) ? [code] : null
}

function pair(
  a: string,
  b: string,
  locale: string,
  allowIso: boolean
): Pick<CurrencyQuery, 'from' | 'to'> | null {
  const from = resolve(a, locale, allowIso)
  const to = resolve(b, locale, allowIso)
  if (!from || !to || from[0] === to[0]) return null
  return { from, to }
}

/** "<from> to|in|into|kaç|->|→ <to>", or "<from> <to>" without a connector. */
function splitPair(
  rest: string,
  locale: string,
  allowIso: boolean
): Pick<CurrencyQuery, 'from' | 'to'> | null {
  const m = PAIR.exec(rest)
  if (m) return pair(m[1], m[2], locale, allowIso)
  const words = rest.split(' ')
  for (let i = 1; i < words.length; i++) {
    const found = pair(words.slice(0, i).join(' '), words.slice(i).join(' '), locale, allowIso)
    if (found) return found
  }
  return null
}

/**
 * "<amount> <cur> [to|in|into|kaç|->|→] <cur>", "<symbol><amount> to <cur>",
 * or "<cur> [to] <cur>" (amount 1), else null. Amounts take `k` / `m`
 * suffixes and either decimal style. Any ISO code is accepted with an amount;
 * without one only listed currencies are, so "all try" stays plain text.
 */
export function parseCurrencyQuery(text: string, locale: string): CurrencyQuery | null {
  const s = normalize(text)
  if (!s) return null

  const amountFirst = AMOUNT_FIRST.exec(s)
  if (amountFirst) {
    const found = splitPair(amountFirst[3], locale, true)
    return found
      ? { amount: readAmount(amountFirst[1], amountFirst[2]), ...found, explicit: true }
      : null
  }

  const symbolFirst = SYMBOL_FIRST.exec(s)
  if (symbolFirst) {
    const target = symbolFirst[4].replace(LEADING_CONNECTOR, '')
    const found = target && pair(symbolFirst[1], target, locale, true)
    return found
      ? { amount: readAmount(symbolFirst[2], symbolFirst[3]), ...found, explicit: true }
      : null
  }

  const found = splitPair(s, locale, false)
  return found ? { amount: 1, ...found, explicit: false } : null
}

/** Units of `to` per one `from`, pivoting through the table base, or null. */
export function crossRate(from: string, to: string, table: RateTable): number | null {
  const rate = (code: string) => (code === table.base ? 1 : table.rates[code])
  const f = rate(from)
  const t = rate(to)
  if (!Number.isFinite(f) || !Number.isFinite(t) || f <= 0) return null
  return t / f
}

export function convertCurrency(
  amount: number,
  from: string,
  to: string,
  table: RateTable
): number | null {
  const rate = crossRate(from, to, table)
  return rate === null ? null : amount * rate
}

const minorCache = new Map<string, number>()

/** Decimal digits of the currency (JPY 0, USD 2, KWD 3); 2 when unknown. */
export function minorUnits(code: string): number {
  let digits = minorCache.get(code)
  if (digits === undefined) {
    try {
      digits = new Intl.NumberFormat('en', { style: 'currency', currency: code }).resolvedOptions()
        .maximumFractionDigits!
    } catch {
      digits = 2
    }
    minorCache.set(code, digits)
  }
  return digits
}

function safeLocale(locale: string): string {
  try {
    return Intl.getCanonicalLocales(locale)[0] ?? 'en'
  } catch {
    return 'en'
  }
}

/** The currency's minor units, or 3 significant digits when that would round to 0. */
function amountOptions(value: number, code: string): Intl.NumberFormatOptions {
  const digits = minorUnits(code)
  if (value !== 0 && Math.abs(value) < 0.5 * 10 ** -digits) return { maximumSignificantDigits: 3 }
  return { minimumFractionDigits: digits, maximumFractionDigits: digits }
}

/** Grouped and rounded for display: `5,059.00` (en), `5.059,00` (tr), `1,235` (JPY). */
export function formatAmount(value: number, code: string, locale: string): string {
  return new Intl.NumberFormat(safeLocale(locale), amountOptions(value, code)).format(value)
}

/** Rounded like `formatAmount`, as a plain number for the clipboard. */
export function roundAmount(value: number, code: string): number {
  return Number(
    new Intl.NumberFormat('en', { ...amountOptions(value, code), useGrouping: false }).format(value)
  )
}

/** A unit rate: 2–4 decimals from 1 up (`50.5901`), 4 significant digits below (`0.01977`). */
export function formatRate(rate: number, locale: string): string {
  const options: Intl.NumberFormatOptions =
    rate >= 1
      ? { minimumFractionDigits: 2, maximumFractionDigits: 4 }
      : { maximumSignificantDigits: 4 }
  return new Intl.NumberFormat(safeLocale(locale), options).format(rate)
}

/** `YYYY-MM-DD` as a short day and month: `23 Nov`, `23 Kas`, `11月23日`. */
export function formatRateDate(date: string, locale: string): string {
  const language = safeLocale(locale).split('-')[0]
  const d = new Date(`${date}T00:00:00Z`)
  if (Number.isNaN(d.getTime())) return date
  return new Intl.DateTimeFormat(language === 'en' ? 'en-GB' : language, {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(d)
}

/**
 * The extension locale (en / tr / ja) carries no region, so the system
 * locale's region is borrowed when the language matches: `$` is CAD for an
 * `en-CA` system running Nuxy in English.
 */
export function userLocale(
  extLocale: string,
  systemLocale: string = Intl.DateTimeFormat().resolvedOptions().locale
): string {
  const ext = safeLocale(extLocale)
  const sys = safeLocale(systemLocale)
  return ext.includes('-') || sys.split('-')[0] !== ext ? ext : sys
}
