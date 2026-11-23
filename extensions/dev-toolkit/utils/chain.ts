import type { ChainStep, Translate } from '../types.ts'
import { detect } from './detect.ts'
import { parseJsonInput } from './kinds/json.ts'

/** Older steps are dropped beyond this. */
export const MAX_CHAIN = 20

export interface PendingInput {
  /** What the one-line omnibar shows. */
  shown: string
  /** The full (possibly multi-line) value it stands for. */
  full: string
}

export function pushStep(chain: ChainStep[], input: string, labels: string[]): ChainStep[] {
  return [...chain, { input, labels }].slice(-MAX_CHAIN)
}

/** The previous input and the chain without it; null when there is nothing to go back to. */
export function popStep(chain: ChainStep[]): { chain: ChainStep[]; input: string } | null {
  const last = chain.at(-1)
  return last ? { chain: chain.slice(0, -1), input: last.input } : null
}

/** Breadcrumb: every step, then the current input. Empty without a chain. */
export function crumbs(chain: ChainStep[], current: string[]): string[] {
  return chain.length ? [...chain.flatMap((s) => s.labels), ...current] : []
}

/** The kind of `input`, plus its JSON path when it has one. */
export function inputLabels(input: string, t: Translate): string[] {
  const top = detect(input)[0]
  const labels = [t(`kind.${top.kind}`)]
  if (top.kind === 'json') {
    const path = parseJsonInput(input.trim())?.path
    if (path) labels.push(path)
  }
  return labels
}

/** A value fit for the single-line omnibar: line breaks and their indent become one space. */
export function omnibarText(value: string): string {
  return value.replace(/\s*\r?\n\s*/g, ' ').trim()
}

/** The input a query stands for: the full chained value while the omnibar still shows it. */
export function resolveInput(query: string, pending: PendingInput | null): string {
  return pending && query === pending.shown ? pending.full : query
}
