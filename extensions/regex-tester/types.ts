/** The engine a pattern runs in. `js` runs in a Web Worker, the others in a subprocess. */
export type Flavour = 'js' | 'pcre' | 'py' | 'go'

export const FLAVOURS: Flavour[] = ['js', 'pcre', 'py', 'go']

/** Languages of the Code panel. */
export type CodeLanguage = 'js' | 'ts' | 'py' | 'go' | 'rust' | 'php' | 'java' | 'csharp'

export const CODE_LANGUAGES: CodeLanguage[] = [
  'js',
  'ts',
  'py',
  'go',
  'rust',
  'php',
  'java',
  'csharp',
]

/** The right panel, cycled with Tab. */
export type Panel = 'matches' | 'explain' | 'replace' | 'code'

export const PANELS: Panel[] = ['matches', 'explain', 'replace', 'code']

/** `t(key, vars, count)`, as `core.i18n.t` and the frontend translator. */
export type Translate = (
  key: string,
  vars?: Record<string, string | number>,
  count?: number
) => string

export interface QueryError {
  /** Locale key under `error.` */
  key: 'flagUnknown' | 'flagDuplicate' | 'flagsUV' | 'unterminated'
  vars?: Record<string, string>
}

/** The omnibar query, split up. */
export interface ParsedQuery {
  flavour: Flavour
  source: string
  flags: string
  /** Text after `→` / `->`; null without an arrow. */
  replacement: string | null
  error: QueryError | null
}

export interface GroupValue {
  /** 1-based group number. */
  index: number
  name: string | null
  /** null when the group did not take part in the match (`undefined` in JS). */
  value: string | null
  /** UTF-16 offsets into the text; null when the engine does not report them. */
  start: number | null
  end: number | null
}

export interface Match {
  /** UTF-16 offsets into the text. */
  start: number
  end: number
  text: string
  groups: GroupValue[]
}

/** A changed span in the replaced text. */
export interface Span {
  start: number
  end: number
}

export interface ReplaceResult {
  text: string
  spans: Span[]
}

export interface MatchResult {
  matches: Match[]
  /** More matches exist than `limit`. */
  truncated: boolean
  /** The main-thread fallback ran out of its time slice. */
  partial?: boolean
  replaced: ReplaceResult | null
  /** Shown under the results, e.g. "groups need pcre2test". */
  note?: string
}

export interface MatchRequest {
  source: string
  flags: string
  text: string
  replacement: string | null
  limit: number
  /** `performance.now()` deadline, checked between matches (main-thread fallback only). */
  deadline?: number
}

export interface Missing {
  program: string
  pkg: string
}

export type RunOutcome =
  | { status: 'ok'; result: MatchResult }
  | { status: 'timeout' }
  | { status: 'error'; message: string }
  | { status: 'missing'; missing: Missing[] }
  | { status: 'cancelled' }
  /** No worker, and the static check says the pattern can hang the UI thread. */
  | { status: 'unsafe' }

/** Payload of the private `runFlavour` channel. */
export interface RunFlavourPayload {
  flavour: Exclude<Flavour, 'js'>
  source: string
  flags: string
  text: string
  replacement: string | null
}

export interface RegexSettings {
  defaultFlags: string
  timeoutMs: number
  defaultFlavour: Flavour
  codeLanguage: CodeLanguage
}

export interface LibraryEntry {
  id: string
  category: 'contact' | 'network' | 'time' | 'code' | 'local' | 'files'
  source: string
  flags: string
  /** Samples the pattern must match (one per line in the test text). */
  matches: string[]
  /** Samples it must not match. */
  rejects: string[]
}
