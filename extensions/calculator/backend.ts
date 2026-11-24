// cspell:words exchangerate
import type { CoreContext } from '@nuxyorg/extension-sdk'
import { safeEvalMath } from './safe-eval.ts'
import { convertUnits, formatNumber, parseConversion } from './units.ts'
import {
  crossRate,
  formatAmount,
  formatRate,
  formatRateDate,
  parseCurrencyQuery,
  roundAmount,
  userLocale,
  type CurrencyQuery,
} from './currency.ts'
import { createRates, RatesUnavailableError, type Rates } from './rates.ts'
import type { CalcResultItem, EvalResult, RateSource } from './types.ts'

const SOURCE_LABEL: Record<RateSource, string> = {
  ecb: 'ECB',
  // ExchangeRate-API's open access terms require this attribution.
  'open-er': 'Rates by ExchangeRate-API (exchangerate-api.com)',
}

const RATES_UNAVAILABLE: CalcResultItem = {
  id: 'currency-unavailable',
  title: 'Exchange rates unavailable',
  subtitle: 'Frankfurter and ExchangeRate-API did not answer, and no rates are cached',
}

/** One row per reading of the query (several only for `$` / `¥`), most likely first. */
function currencyItems(query: CurrencyQuery, { table, offline }: Rates, locale: string) {
  const source = `${SOURCE_LABEL[table.source]}, ${formatRateDate(table.date, locale)}${offline ? ', offline' : ''}`
  const items: CalcResultItem[] = []
  for (const from of query.from) {
    for (const to of query.to) {
      const rate = from === to ? null : crossRate(from, to, table)
      if (rate === null) continue
      const converted = query.amount * rate
      items.push({
        id: items.length === 0 ? 'currency-result' : `currency-result-${from}-${to}`,
        title: `= ${formatAmount(converted, to, locale)} ${to}`,
        subtitle: `1 ${from} = ${formatRate(rate, locale)} ${to} · ${source}`,
        value: roundAmount(converted, to),
      })
    }
  }
  return items
}

export function register(core: CoreContext): void {
  const rates = createRates(core)

  core.registry.registerProvider({
    name: 'calculator',
  })

  core.ipc.handle(
    'eval',
    async (payload: unknown): Promise<EvalResult> => {
      const text = (payload as { text?: string } | null | undefined)?.text ?? ''
      const conversion = parseConversion(text)
      if (conversion) {
        const { value, from, to } = conversion
        const converted = convertUnits(value, from, to)
        return {
          items: [
            {
              id: 'unit-result',
              title: `= ${formatNumber(converted)} ${to.symbol}`,
              subtitle: `${formatNumber(value)} ${from.symbol} → ${to.symbol}`,
              value: converted,
            },
          ],
        }
      }
      const locale = userLocale(core.i18n?.locale ?? 'en')
      const currency = parseCurrencyQuery(text, locale)
      if (currency) {
        try {
          const found = await rates.get([...new Set([...currency.from, ...currency.to])])
          const items = currencyItems(currency, found, locale)
          return { items: items.length > 0 ? items : [RATES_UNAVAILABLE] }
        } catch (err) {
          if (!(err instanceof RatesUnavailableError)) {
            core.logger.error('calculator: currency conversion failed', String(err))
          }
          return { items: [RATES_UNAVAILABLE] }
        }
      }
      const result = safeEvalMath(text)
      if (!Number.isNaN(result)) {
        return {
          items: [
            {
              id: 'calc-result',
              title: `= ${result}`,
              subtitle: 'Calculator Provider',
              value: result,
            },
          ],
        }
      }
      return { items: [] }
    },
    { expose: 'public' }
  )
}
