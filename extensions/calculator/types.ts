export interface CalcResultItem {
  id: string
  title: string
  subtitle: string
  /** Copied on Enter; absent for rows with nothing to copy ("rates unavailable"). */
  value?: number
}

export interface EvalResult {
  items: CalcResultItem[]
}

export type RateSource = 'ecb' | 'open-er'

export interface RateTable {
  source: RateSource
  /** The currency the rates are quoted against (its own rate is 1). */
  base: string
  /** Publication date of the rates, `YYYY-MM-DD`. */
  date: string
  /** When the table was fetched, in epoch milliseconds. */
  fetchedAt: number
  /** Units of each currency per one `base`. */
  rates: Record<string, number>
}
