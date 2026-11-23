import type { Conversion, ConversionContext, JsonIndent, Kind } from '../../types.ts'
import { PathError, queryJson, splitJsonQuery } from '../json-path.ts'
import { jsonToTs } from '../json-to-ts.ts'
import { jsonToYaml } from '../json-to-yaml.ts'

/** Over this many characters only validate and minify are offered. */
export const LARGE_JSON = 5 * 1024 * 1024

const looksLikeJson = (s: string) => s.startsWith('{') || s.startsWith('[')

interface Parsed {
  value: unknown
  /** The JSON text (without a path). */
  json: string
  path: string | null
}

/** Parses `input`, or `JSON | path`; null when there is no object or array. */
export function parseJsonInput(input: string): Parsed | null {
  if (!looksLikeJson(input)) return null
  const tryParse = (json: string): unknown => {
    try {
      const value: unknown = JSON.parse(json)
      return value !== null && typeof value === 'object' ? value : undefined
    } catch {
      return undefined
    }
  }
  const whole = tryParse(input)
  if (whole !== undefined) return { value: whole, json: input, path: null }
  const split = splitJsonQuery(input)
  if (!split) return null
  const value = tryParse(split.json)
  return value === undefined ? null : { value, json: split.json, path: split.path }
}

export interface JsonErrorDetail {
  message: string
  line: number
  column: number
  /** The offending line, then a caret under the column. */
  excerpt: string
}

/** Where JSON.parse failed, with a caret excerpt. */
export function jsonErrorDetail(input: string): JsonErrorDetail {
  let message = ''
  try {
    JSON.parse(input)
  } catch (err) {
    message = err instanceof Error ? err.message : String(err)
  }
  const m = /position (\d+)/.exec(message)
  const position = m ? Math.min(Number(m[1]), input.length) : input.length
  const before = input.slice(0, position)
  const line = before.split('\n').length
  const lineStart = before.lastIndexOf('\n') + 1
  const column = position - lineStart + 1
  const lineEnd = input.indexOf('\n', lineStart)
  const lineText = input.slice(lineStart, lineEnd < 0 ? undefined : lineEnd)
  const clean = message
    .replace(/\s*\(line \d+ column \d+\)/, '')
    .replace(/ in JSON at position \d+/, '')
  return {
    message: clean,
    line,
    column,
    excerpt: `${lineText}\n${' '.repeat(column - 1)}^`,
  }
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys)
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.keys(v)
        .sort()
        .map((k) => [k, sortKeys((v as Record<string, unknown>)[k])])
    )
  }
  return v
}

const INDENT: Record<JsonIndent, string | number> = { '2': 2, '4': 4, tab: '\t' }
const INDENT_IDS: Record<JsonIndent, string> = { '2': 'pretty2', '4': 'pretty4', tab: 'prettyTab' }

function pathResult(values: unknown[]): string {
  return values
    .map((v) => (typeof v === 'string' ? v : (JSON.stringify(v, null, 2) ?? 'null')))
    .join('\n')
}

function pathErrorText(err: unknown, ctx: ConversionContext): string {
  if (err instanceof PathError) return ctx.t(`path.error.${err.code}`, err.vars)
  return err instanceof Error ? err.message : String(err)
}

export const jsonKind: Kind = {
  kind: 'json',

  detect(input) {
    if (!looksLikeJson(input)) return 0
    return parseJsonInput(input) ? 0.99 : 0.5
  },

  conversions(input, ctx): Conversion[] {
    const { t } = ctx
    const parsed = parseJsonInput(input)
    if (!parsed) {
      if (!looksLikeJson(input)) return []
      return [
        {
          id: 'validate',
          label: t('json.invalid'),
          tone: 'error',
          run: () => {
            const d = jsonErrorDetail(input)
            return `${t('json.error', { line: d.line, column: d.column, message: d.message })}\n\n${d.excerpt}`
          },
        },
      ]
    }

    const { value, path } = parsed
    const minify = (): string => JSON.stringify(value)
    const validate = (): string => {
      const count = Array.isArray(value) ? value.length : Object.keys(value as object).length
      const summary = Array.isArray(value)
        ? t('json.summaryArray', { count }, count)
        : t('json.summaryObject', { count }, count)
      return t('json.valid', { summary })
    }
    if (parsed.json.length > LARGE_JSON) {
      return [
        { id: 'validate', label: t('json.validate'), run: validate },
        { id: 'minify', label: t('json.minify'), run: minify, language: 'json' },
      ]
    }

    const list: Conversion[] = []
    if (path !== null) {
      let result: string
      let failed = false
      try {
        result = pathResult(queryJson(value, path))
      } catch (err) {
        result = pathErrorText(err, ctx)
        failed = true
      }
      list.push({
        id: 'path',
        label: t('json.path', { path }),
        run: () => result,
        ...(failed ? { tone: 'error' as const } : { language: 'json' as const }),
      })
    }

    const order: JsonIndent[] = [
      ctx.settings.jsonIndent,
      ...(['2', '4', 'tab'] as JsonIndent[]).filter((i) => i !== ctx.settings.jsonIndent),
    ]
    for (const indent of order) {
      list.push({
        id: INDENT_IDS[indent],
        label: t('json.pretty', {
          indent:
            indent === 'tab' ? t('json.indentTab') : t('json.indentSpaces', { count: indent }),
        }),
        run: () => JSON.stringify(value, null, INDENT[indent]),
        language: 'json',
      })
    }
    list.push(
      { id: 'minify', label: t('json.minify'), run: minify, language: 'json' },
      {
        id: 'sortKeys',
        label: t('json.sortKeys'),
        run: () => JSON.stringify(sortKeys(value), null, INDENT[ctx.settings.jsonIndent]),
        language: 'json',
      },
      { id: 'validate', label: t('json.validate'), run: validate },
      {
        id: 'yaml',
        label: t('json.yaml'),
        run: () => jsonToYaml(value),
        expensive: true,
        language: 'yaml',
      },
      {
        id: 'typescript',
        label: t('json.typescript'),
        run: () => jsonToTs(value),
        expensive: true,
        language: 'typescript',
      },
      { id: 'escape', label: t('json.escape'), run: () => JSON.stringify(minify()) }
    )
    return list
  },
}
