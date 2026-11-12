import type { QbitConnectionState } from '../types.ts'

export interface ConnectionErrorView {
  /** Headline: what went wrong, in the user's language. */
  message: string
  /** What to do about it. */
  hint: string
  /** Raw error text, shown only when the cause is not one of the known states. */
  detail: string | null
}

const KNOWN: Partial<Record<QbitConnectionState, string>> = {
  misconfigured: 'misconfigured',
  auth_failed: 'authFailed',
  unreachable: 'unreachable',
}

/** Localized headline + hint for a failed list load, by connection state. */
export function connectionErrorView(
  state: QbitConnectionState | null,
  rawMessage: string,
  t: (key: string) => string
): ConnectionErrorView {
  const key = state ? KNOWN[state] : undefined
  if (key) return { message: t(`error.${key}`), hint: t(`error.${key}Hint`), detail: null }
  return { message: t('error.loadFailed'), hint: t('error.loadFailedHint'), detail: rawMessage }
}
