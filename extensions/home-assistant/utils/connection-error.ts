import type { HaConnectionState } from '../types.ts'

export interface ConnectionErrorView {
  message: string
  hint: string
  detail: string | null
}

const KNOWN: Partial<Record<HaConnectionState, string>> = {
  misconfigured: 'misconfigured',
  auth_failed: 'authFailed',
  unreachable: 'unreachable',
}

/** Localized headline + hint for a failed list load, by connection state. */
export function connectionErrorView(
  state: HaConnectionState | null,
  rawMessage: string,
  t: (key: string) => string
): ConnectionErrorView {
  const key = state ? KNOWN[state] : undefined
  if (key) return { message: t(`error.${key}`), hint: t(`error.${key}Hint`), detail: null }
  return { message: t('error.loadFailed'), hint: t('error.loadFailedHint'), detail: rawMessage }
}
