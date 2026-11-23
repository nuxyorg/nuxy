import type { CheckId, CheckResult, DetailValue } from '../types.ts'

/** Read access to a run's results by check id. */
export interface Results {
  get(id: CheckId): CheckResult | undefined
  status(id: CheckId): CheckResult['status'] | undefined
  num(id: CheckId, key: string): number | null
  str(id: CheckId, key: string): string | null
  detail(id: CheckId, key: string): DetailValue | undefined
}

export function readResults(results: readonly CheckResult[]): Results {
  const byId = new Map(results.map((r) => [r.id, r]))
  const detail = (id: CheckId, key: string) => byId.get(id)?.details[key]
  return {
    get: (id) => byId.get(id),
    status: (id) => byId.get(id)?.status,
    detail,
    num: (id, key) => {
      const v = detail(id, key)
      return typeof v === 'number' && Number.isFinite(v) ? v : null
    },
    str: (id, key) => {
      const v = detail(id, key)
      return typeof v === 'string' && v ? v : null
    },
  }
}
