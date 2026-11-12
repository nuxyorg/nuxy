/**
 * Omnibar filter language, VS Code extension-search style:
 *   @installed @explicit @deps @aur @orphans @updates   — package sets (local)
 *   @repo:extra  @group:gnome  @category:"Audio Video"   — facets
 *   @sort:installed|size|name                            — ordering
 * Everything else is free text: spaces AND the words ("web browser"), commas list
 * several packages at once ("mpv, ffmpeg", see `splitQueryGroups`).
 *
 * Thin wrapper over the generic token parser in `@nuxyorg/core`.
 */
import {
  applyToken as coreApplyToken,
  hasToken as coreHasToken,
  parseTokens,
  removeToken as coreRemoveToken,
  valueToken as coreValueToken,
  type TokenSpec,
} from '@nuxyorg/core'

export const SET_FILTERS = ['installed', 'explicit', 'deps', 'aur', 'orphans', 'updates'] as const
export type SetFilter = (typeof SET_FILTERS)[number]

export const SORTS = ['installed', 'size', 'name'] as const
export type SortKey = (typeof SORTS)[number]

const VALUE_KEYS = ['repo', 'group', 'category', 'sort'] as const
type ValueKey = (typeof VALUE_KEYS)[number]

const SPEC: TokenSpec = { flags: SET_FILTERS, keys: VALUE_KEYS }

export interface ParsedQuery {
  text: string
  sets: SetFilter[]
  repo?: string
  group?: string
  category?: string
  sort?: SortKey
}

export function parseQuery(query: string): ParsedQuery {
  const { text, flags, values } = parseTokens(query, SPEC)
  const parsed: ParsedQuery = { text, sets: [...flags] as SetFilter[] }
  for (const key of ['repo', 'group', 'category'] as const) {
    if (values[key]) parsed[key] = values[key]
  }
  const sort = values.sort?.toLowerCase()
  if (sort && (SORTS as readonly string[]).includes(sort)) parsed.sort = sort as SortKey
  return parsed
}

/**
 * Local mode lists installed packages: blank query, any set filter, or filters only
 * installed data has (group, category). Otherwise text searches the repositories.
 */
export function isLocalQuery(q: ParsedQuery): boolean {
  return q.text === '' || q.sets.length > 0 || q.group !== undefined || q.category !== undefined
}

/** `@category:"Audio Video"` style token for a key/value filter. */
export function valueToken(key: ValueKey, value: string): string {
  return coreValueToken(key, value)
}

export function hasToken(query: string, token: string): boolean {
  return coreHasToken(query, token, SPEC)
}

/** Toggles `token`: removes it if present, else adds it (replacing a same-key value). */
export function applyToken(query: string, token: string): string {
  return coreApplyToken(query, token, SPEC)
}

/** Removes every filter token (`'all'`), keeping the free text. */
export function removeToken(query: string, which: 'all'): string {
  return coreRemoveToken(query, which, SPEC)
}

/**
 * Free text → search groups: commas separate packages ("mpv, ffmpeg" lists
 * both), spaces inside a group are AND terms ("web browser"). Empty groups
 * (stray commas) are dropped.
 */
export function splitQueryGroups(text: string): string[][] {
  return text
    .split(',')
    .map((group) => group.trim().split(/\s+/).filter(Boolean))
    .filter((terms) => terms.length > 0)
}
