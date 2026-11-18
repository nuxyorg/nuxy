import { DEEPLINK_BACKGROUND_EVENT_TYPE, kernelLogger, type DeeplinkPayload } from '@nuxyorg/core'
import { activeWorkers } from '../spawn/active-workers.js'

const log = kernelLogger.child('Deeplink')

/** Background deeplinks accepted per extension per second (token bucket, burst = rate). */
export const BACKGROUND_DEEPLINKS_PER_SECOND = 5

export type BackgroundDeliveryResult =
  | { ok: true; background: true }
  | { ok: false; error: 'no-worker' | 'rate-limited' }

interface Bucket {
  tokens: number
  updatedAt: number
  lastWarnAt: number
}

const buckets = new Map<string, Bucket>()

/** Test hook: forget all rate-limit state. */
export function resetBackgroundDeeplinkLimits(): void {
  buckets.clear()
}

function takeToken(extensionId: string, now: number): { ok: boolean; bucket: Bucket } {
  let bucket = buckets.get(extensionId)
  if (!bucket) {
    bucket = { tokens: BACKGROUND_DEEPLINKS_PER_SECOND, updatedAt: now, lastWarnAt: -Infinity }
    buckets.set(extensionId, bucket)
  }
  const refill = ((now - bucket.updatedAt) / 1000) * BACKGROUND_DEEPLINKS_PER_SECOND
  bucket.tokens = Math.min(BACKGROUND_DEEPLINKS_PER_SECOND, bucket.tokens + refill)
  bucket.updatedAt = now
  if (bucket.tokens < 1) return { ok: false, bucket }
  bucket.tokens -= 1
  return { ok: true, bucket }
}

/**
 * Sends a background deeplink (a path listed in `deeplinks.background`) to
 * the extension's worker, where `core.deeplinks.onBackground` listeners get
 * it. The window and the renderer are never involved. Excess traffic above
 * {@link BACKGROUND_DEEPLINKS_PER_SECOND} per extension is dropped with at
 * most one warning per second. Logs never contain the query.
 */
export function deliverBackgroundDeeplink(payload: DeeplinkPayload): BackgroundDeliveryResult {
  const now = Date.now()
  const { ok, bucket } = takeToken(payload.extensionId, now)
  if (!ok) {
    if (now - bucket.lastWarnAt >= 1000) {
      bucket.lastWarnAt = now
      log.warn(
        `Background deeplinks for "${payload.extensionId}" over ${BACKGROUND_DEEPLINKS_PER_SECOND}/s, dropping`
      )
    }
    return { ok: false, error: 'rate-limited' }
  }

  const worker = activeWorkers.get(payload.extensionId)
  if (!worker) {
    log.warn(
      `Background deeplink for "${payload.extensionId}" (path "${payload.path}") dropped: worker not running`
    )
    return { ok: false, error: 'no-worker' }
  }

  log.silly(`Background deeplink to "${payload.extensionId}" (path "${payload.path}")`)
  worker.postMessage({ kind: 'event', type: DEEPLINK_BACKGROUND_EVENT_TYPE, payload })
  return { ok: true, background: true }
}
