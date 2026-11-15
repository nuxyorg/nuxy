import type { DeeplinkSource } from '@nuxyorg/core'

/**
 * `confirmDeeplinks` setting: when a download that arrives by deeplink waits
 * for the user to confirm it in the tool.
 *  - `external`: only links from outside Nuxy (browser, `xdg-open`, socket)
 *  - `always`: every deeplink, also handoffs from other extensions
 *  - `never`: start right away
 */
export type ConfirmMode = 'external' | 'always' | 'never'

const MODES: readonly ConfirmMode[] = ['external', 'always', 'never']

/** A saved setting value, or `external` (the safe default) for anything unknown. */
export function parseConfirmMode(value: unknown): ConfirmMode {
  return MODES.includes(value as ConfirmMode) ? (value as ConfirmMode) : 'external'
}

/** Whether a deeplink from `source` must wait for confirmation. An unknown source counts as external. */
export function needsConfirmation(
  mode: ConfirmMode,
  source: DeeplinkSource | null | undefined
): boolean {
  if (mode === 'always') return true
  if (mode === 'never') return false
  return source !== 'internal'
}
