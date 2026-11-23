/**
 * The "new download" form. A link typed or pasted into the tool's search bar opens it;
 * its choices live in the query as tokens, so they can be typed as well as picked:
 *
 *   https://example.com/file.iso @via:aria2 @parts:16 @dir:~/Images @name:linux.iso
 *
 * - `@via`   — `aria2` (several connections at once) or `curl` (one connection)
 * - `@parts` — connections for aria2 (1–16)
 * - `@dir`   — destination folder (`~/…` or absolute)
 * - `@name`  — file name (default: from the url)
 */
import { parseTokens, setToken, valueToken, type TokenSpec } from '@nuxyorg/core'
import { clampConnections } from './aria2.ts'

export type Engine = 'aria2' | 'curl'

export const ADD_SPEC: TokenSpec = { keys: ['via', 'parts', 'dir', 'name'] }

/** Part counts offered by Left / Right. */
export const PART_CHOICES = [2, 4, 8, 16] as const

/** What the form starts from (see the backend's `addDefaults` channel). */
export interface AddDefaults {
  engine: Engine
  connections: number
  /** Folder used when no `@dir` is given. */
  dir: string
  /** Whether aria2c is installed. */
  aria2: boolean
  /** Folders offered by Left / Right on the folder row. */
  folders: string[]
}

export interface AddDraft {
  url: string
  engine: Engine
  connections: number
  dir: string
  fileName: string | null
}

export type FormRow = 'via' | 'parts' | 'dir' | 'name'

function isHttpUrl(text: string): boolean {
  if (/\s/.test(text)) return false
  try {
    const parsed = new URL(text)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

/** The download the query describes, or null when its free text is not one http(s) url. */
export function parseAddQuery(query: string, defaults: AddDefaults): AddDraft | null {
  const { text, values } = parseTokens(query.trim(), ADD_SPEC)
  if (!isHttpUrl(text)) return null
  const via = values.via?.toLowerCase()
  const wanted: Engine = via === 'aria2' || via === 'curl' ? via : defaults.engine
  return {
    url: text,
    engine: wanted === 'aria2' && defaults.aria2 ? 'aria2' : 'curl',
    connections: values.parts ? clampConnections(values.parts) : defaults.connections,
    dir: values.dir?.trim() || defaults.dir,
    fileName: values.name?.trim() || null,
  }
}

/** Rows of the form, top to bottom. */
export function formRows(draft: AddDraft): FormRow[] {
  return draft.engine === 'aria2' ? ['via', 'parts', 'dir', 'name'] : ['via', 'dir', 'name']
}

function wrap(index: number, length: number): number {
  return ((index % length) + length) % length
}

/** The query with `row`'s choice moved one step (`step` 1 = next, -1 = previous). */
export function cycleOption(
  query: string,
  row: FormRow,
  step: 1 | -1,
  defaults: AddDefaults
): string {
  const draft = parseAddQuery(query, defaults)
  if (!draft) return query
  switch (row) {
    case 'via': {
      if (!defaults.aria2) return query
      const next: Engine = draft.engine === 'aria2' ? 'curl' : 'aria2'
      return setToken(query, valueToken('via', next), ADD_SPEC)
    }
    case 'parts': {
      const choices: readonly number[] = PART_CHOICES
      const at = choices.indexOf(draft.connections)
      let next: number
      if (at >= 0) next = choices[wrap(at + step, choices.length)]
      else if (step > 0) next = choices.find((c) => c > draft.connections) ?? choices[0]
      else next = [...choices].reverse().find((c) => c < draft.connections) ?? choices.at(-1)!
      return setToken(query, valueToken('parts', String(next)), ADD_SPEC)
    }
    case 'dir': {
      if (defaults.folders.length === 0) return query
      const at = defaults.folders.indexOf(draft.dir)
      const next =
        at >= 0
          ? defaults.folders[wrap(at + step, defaults.folders.length)]
          : defaults.folders[step > 0 ? 0 : defaults.folders.length - 1]
      return setToken(query, valueToken('dir', next), ADD_SPEC)
    }
    case 'name':
      return query
  }
}

/** Part counts the connections stepper lists: the standard ones plus `current` if typed. */
export function partChoices(current: number): number[] {
  const list: number[] = [...PART_CHOICES]
  if (!list.includes(current)) list.push(current)
  return list.sort((a, b) => a - b)
}
