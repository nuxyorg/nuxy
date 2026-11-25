import en from '../locales/en.json'

type Dict = Record<string, unknown>

function lookup(obj: Dict, key: string): string | undefined {
  const parts = key.split('.')
  let cur: unknown = obj
  for (const p of parts) {
    if (!cur || typeof cur !== 'object') return undefined
    cur = (cur as Dict)[p]
  }
  return typeof cur === 'string' ? cur : undefined
}

/** Simple `{var}` interpolator over en.json for backend tests. */
export function t(key: string, vars?: Record<string, string | number>): string {
  let s = lookup(en as Dict, key) ?? key
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      s = s.replaceAll(`{${k}}`, String(v))
    }
  }
  return s
}
