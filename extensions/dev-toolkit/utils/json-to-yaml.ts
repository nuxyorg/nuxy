/** Strings that YAML would read as something other than a plain string. */
const RESERVED = /^(?:true|false|yes|no|on|off|null|~|y|n)$/i
const NUMBER_LIKE =
  /^[-+]?(?:\d[\d_]*(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$|^0x[0-9a-f]+$|^0o[0-7]+$|^[-+]?\.(?:inf|nan)$/i
const INDICATOR_START = /^[-?:,[\]{}#&*!|>'"%@`]/

function needsQuotes(s: string): boolean {
  return (
    s === '' ||
    s !== s.trim() ||
    RESERVED.test(s) ||
    NUMBER_LIKE.test(s) ||
    INDICATOR_START.test(s) ||
    s.includes(':') ||
    s.includes(' #') ||
    /[\n\r\t\\"]/.test(s) ||
    // eslint-disable-next-line no-control-regex
    /[\u0000-\u001f\u007f]/.test(s)
  )
}

function scalar(v: unknown): string {
  if (v === null) return 'null'
  if (typeof v === 'string') return needsQuotes(v) ? JSON.stringify(v) : v
  return String(v)
}

const isContainer = (v: unknown): v is object => typeof v === 'object' && v !== null

function isEmpty(v: object): boolean {
  return Array.isArray(v) ? v.length === 0 : Object.keys(v).length === 0
}

function emptyText(v: object): string {
  return Array.isArray(v) ? '[]' : '{}'
}

/** Lines for `v` at `indent`; the first line is written after a prefix by the caller. */
function lines(v: unknown, indent: string): string[] {
  if (!isContainer(v) || isEmpty(v)) return [isContainer(v) ? emptyText(v) : scalar(v)]
  const out: string[] = []
  if (Array.isArray(v)) {
    for (const item of v) {
      const inner = lines(item, `${indent}  `)
      out.push(`${indent}- ${inner[0].trimStart()}`, ...inner.slice(1))
    }
    return out
  }
  for (const [key, value] of Object.entries(v)) {
    const k = scalar(key)
    if (isContainer(value) && !isEmpty(value)) {
      out.push(`${indent}${k}:`, ...lines(value, `${indent}  `))
    } else {
      out.push(`${indent}${k}: ${lines(value, '')[0]}`)
    }
  }
  return out
}

/** A JSON value as block-style YAML. */
export function jsonToYaml(value: unknown): string {
  return lines(value, '').join('\n')
}
