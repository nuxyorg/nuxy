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
