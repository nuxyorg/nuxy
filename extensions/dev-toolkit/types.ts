// cspell:words recognises
/** Every kind of input Dev Toolkit recognises. `generate` answers the empty query. */
export type KindId =
  | 'json'
  | 'jwt'
  | 'base64'
  | 'url'
  | 'unix'
  | 'date'
  | 'duration'
  | 'number'
  | 'uuid'
  | 'cron'
  | 'cidr'
  | 'chmod'
  | 'http'
  | 'color'
  | 'text'
  | 'generate'

/** `t(key, vars, count)`, as `core.i18n.t` and the frontend translator. */
export type Translate = (
  key: string,
  vars?: Record<string, string | number>,
  count?: number
) => string

export type JsonIndent = '2' | '4' | 'tab'

export interface DevSettings {
  jsonIndent: JsonIndent
  /** Valid IANA zone names, shown for dates. */
  extraTimezones: string[]
  passwordLength: number
  passwordSymbols: boolean
  inlineAnswers: boolean
}

export interface ConversionContext {
  t: Translate
  /** BCP 47 locale for numbers, dates and relative times. */
  locale: string
  /** "Now" in epoch ms (relative times, cron next runs). */
  now: number
  settings: DevSettings
}

/** Highlighting for the detail panel. */
export type ResultLanguage = 'json' | 'yaml' | 'typescript' | 'text'

export interface Conversion {
  id: string
  label: string
  run(): string | Promise<string>
  /** May answer in the omnibar (only when the kind scores at least `INLINE_THRESHOLD`). */
  inline?: boolean
  /** Runs only for the selected row (YAML, TypeScript, hashes). */
  expensive?: boolean
  /** A note row rather than a result: an unverified signature, a parse error. */
  tone?: 'warning' | 'error'
  language?: ResultLanguage
  /** `kind:id` of the conversion going the other way (Ctrl+S). */
  reverse?: string
  /** Enter hands the input over to another tool instead of copying. */
  open?: { toolId: string; query: string }
}

/** One recognised kind: one file, one test file. */
export interface Kind {
  kind: KindId
  /** 0…1: how sure we are that `input` (trimmed, non-empty) is this kind. */
  detect(input: string): number
  conversions(input: string, ctx: ConversionContext): Conversion[]
}

export interface Detection {
  kind: KindId
  score: number
}

export interface InlineAnswer {
  kind: KindId
  score: number
  title: string
}

export interface ChainStep {
  /** The input before the step. */
  input: string
  /** Breadcrumb labels for that input (kind, and a JSON path when present). */
  labels: string[]
}
