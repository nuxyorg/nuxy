import type { ListItem, Provider } from '../types.ts'

/** Per-provider budget for a glance answer; slower providers are left out of the row. */
export const GLANCE_TIMEOUT_MS = 300

export type GlanceInvoke = (extId: string, channel: string, payload: unknown) => Promise<unknown>

const TIMED_OUT = Symbol('glance-timeout')

async function evalWithTimeout(
  invoke: GlanceInvoke,
  providerId: string,
  timeoutMs: number
): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), timeoutMs)
  })
  try {
    return await Promise.race([invoke(providerId, 'eval', { text: '', glance: true }), timeout])
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Asks every provider with `providerGlance: true` for one short home-page
 * segment (`eval({ text: '', glance: true })`) in parallel. Each provider gets
 * `timeoutMs`; failures, timeouts and empty answers are skipped. Segments keep
 * provider order and carry `providerId` so Enter can route back to it.
 */
export async function collectGlance(
  providers: Provider[],
  invoke: GlanceInvoke,
  timeoutMs = GLANCE_TIMEOUT_MS
): Promise<ListItem[]> {
  const targets = providers.filter((p) => p.manifest?.providerGlance === true)
  if (targets.length === 0) return []

  const answers = await Promise.all(targets.map((p) => evalWithTimeout(invoke, p.id, timeoutMs)))

  const segments: ListItem[] = []
  answers.forEach((res, i) => {
    if (res === TIMED_OUT) return
    const r = res as { success?: boolean; data?: { items?: unknown } } | null
    if (!r?.success || !Array.isArray(r.data?.items)) return
    const first = r.data.items[0] as ListItem | undefined
    if (!first || typeof first.title !== 'string' || !first.title.trim()) return
    segments.push({ ...first, providerId: targets[i].id })
  })
  return segments
}

/** One status-bar glance source: full text, plus the icon + short value of the compact bar. */
export interface GlanceChip {
  text: string
  short: string
  icon: string | undefined
}

/**
 * Status-bar chips for the glance segments. The compact form uses the item's
 * `glanceShort` (else the full title) and its `icon` (else the provider's
 * manifest icon).
 */
export function glanceChips(segments: ListItem[], providers: Provider[]): GlanceChip[] {
  const manifestIcon = new Map(providers.map((p) => [p.id, p.manifest?.icon]))
  return segments.map((s) => ({
    text: s.title,
    short: s.glanceShort?.trim() || s.title,
    icon: s.icon ?? (s.providerId ? manifestIcon.get(s.providerId) : undefined),
  }))
}

export interface FooterCompactState {
  compact: boolean
  /** Bar width the full form needed when it last got cut, for the texts `key`. */
  fit: { key: string; needed: number } | null
}

/**
 * Whether the home status bar shows its compact form (icons + short values).
 * In the full form `overflow` is how many px the texts are cut by; the bar
 * goes compact and remembers the width the full form needs. In the compact
 * form it goes back once the bar is that wide, or when the texts change (so
 * the new full form gets measured).
 */
export function decideFooterCompact(
  prev: FooterCompactState,
  m: { key: string; barWidth: number; overflow: number }
): FooterCompactState {
  if (prev.compact) {
    if (prev.fit?.key === m.key && m.barWidth < prev.fit.needed) return prev
    return { compact: false, fit: null }
  }
  if (m.overflow > 1) return { compact: true, fit: { key: m.key, needed: m.barWidth + m.overflow } }
  return prev.fit === null ? prev : { compact: false, fit: null }
}
