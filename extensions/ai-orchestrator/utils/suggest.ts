/* cspell:disable -- Turkish/English routing vocabulary and fixtures. */
/**
 * Typing suggestions: the omnibar shows the routed provider's own result as
 * the top card ("8 kere 84" → `= 672`), so the first Enter picks it. The card
 * keeps the provider's item (action, value, icon) and its `providerId`, so
 * Enter runs exactly what that provider would have run for the rewritten query.
 */
import type { ToolName } from '../types.ts'
import type { Resolved, ResolveOptions } from './resolver.ts'

export const TARGETS: Record<ToolName, string> = {
  calculate: 'com.nuxy.calculator',
  convert: 'com.nuxy.calculator',
  weather: 'com.nuxy.weather',
  world_time: 'com.nuxy.world-clock',
  reminder: 'com.nuxy.reminders',
  calendar_event: 'com.nuxy.calendar',
}

/** Typing must stay snappy: a suggestion waits at most this long for the model. */
export const SUGGEST_OPTIONS: ResolveOptions = {
  readyTimeoutMs: 2_500,
  chatTimeoutMs: 3_000,
  supersede: true,
}

const MAX_TEXT = 200

/**
 * Only sentences go to the model: single words (`firefox`, `calc`) and bare
 * expressions (`8*84`) are what the other providers and the tool list are for,
 * and skipping them keeps app launching free of model calls.
 */
export function looksLikeRequest(text: string): boolean {
  const t = text.trim()
  if (!t || t.length > MAX_TEXT) return false
  const words = t.split(/\s+/)
  return words.length >= 2 && words.some((w) => /\p{L}{2,}/u.test(w))
}

interface ProviderItem {
  title?: unknown
  subtitle?: unknown
  [key: string]: unknown
}

export interface SuggestDeps {
  resolver: { resolve: (text: string, opts: ResolveOptions) => Promise<Resolved | null> }
  invoke: (extId: string, channel: string, payload?: unknown) => Promise<unknown>
  log: { warn: (msg: string) => void }
}

export async function suggest(text: string, deps: SuggestDeps): Promise<ProviderItem[]> {
  if (!looksLikeRequest(text)) return []
  let resolved: Resolved | null
  try {
    resolved = await deps.resolver.resolve(text, SUGGEST_OPTIONS)
  } catch {
    return [] // still loading, aborted by a newer keystroke, or unreachable
  }
  if (!resolved) return []

  const target = TARGETS[resolved.tool]
  const evalItems = async (query: string): Promise<ProviderItem[]> => {
    // In a worker, core.extensions.invoke resolves with the handler's bare return
    // value ({ items }) despite its IpcResult type; accept the wrapped shape too.
    const res = (await deps.invoke(target, 'eval', { text: query })) as {
      success?: boolean
      data?: { items?: unknown }
      items?: unknown
    } | null
    const body = res && 'success' in res ? (res.success ? res.data : null) : res
    const items = body?.items
    return Array.isArray(items) ? (items as ProviderItem[]) : []
  }
  let items: ProviderItem[]
  try {
    // The provider already shows its own card for the typed text: a second copy would only repeat it.
    if ((await evalItems(text)).length > 0) return []
    items = await evalItems(resolved.query)
  } catch (err) {
    deps.log.warn(`[AI Orchestrator] ${target} eval failed: ${String(err)}`)
    return []
  }
  if (items.length === 0) return []

  const first = items[0]
  const detail = typeof first.subtitle === 'string' && first.subtitle.trim() ? first.subtitle : ''
  return [
    {
      ...first,
      // Shows what the request became; the provider's own subtitle follows unless it is generic.
      subtitle:
        detail && !/provider$/i.test(detail) ? `${resolved.query} · ${detail}` : resolved.query,
      providerId: target,
      display: 'card',
      confidence: 1,
    },
  ]
}
