/**
 * Admin (root) commands through the kernel (`core.elevate`).
 *
 * Without an admin session every `run` goes through `pkexec` and asks for the password.
 * An admin session (opened with `start(minutes)`) asks once and runs every command
 * without asking until it ends: at its deadline, on `stop()`, or when Nuxy quits.
 */

/** Longest admin session, in minutes. */
export const ELEVATE_MAX_MINUTES = 240

export interface ElevateStatus {
  active: boolean
  /** Epoch ms; null while no session is open. */
  startedAt: number | null
  /** Epoch ms; null while no session is open. */
  expiresAt: number | null
}

export interface ElevateRunRequest {
  /** Program; resolved on root's PATH. Runs without a shell. */
  cmd: string
  args: string[]
  /** Time limit in seconds (default 120, at most 600). */
  timeoutSecs?: number
}

export interface ElevateRunResult {
  /** Exit code. Without a session, 126 = password dialog dismissed, 127 = not authorized. */
  code: number
  stdout: string
  stderr: string
  /** True when it ran through the open admin session (no password asked). */
  viaSession: boolean
  /** The time limit ended it. */
  timedOut?: boolean
}

/**
 * Why `start` or `run` failed, at the start of the error message (`dismissed: …`):
 * `invalid` request, `unavailable` (no pkexec), password `dismissed`, `denied` by polkit,
 * or `failed` otherwise.
 */
export type ElevateErrorCode = 'invalid' | 'unavailable' | 'dismissed' | 'denied' | 'failed'

export const ELEVATE_ERROR_CODES: readonly ElevateErrorCode[] = [
  'invalid',
  'unavailable',
  'dismissed',
  'denied',
  'failed',
]

/** The code at the start of an elevate error message, or null. */
export function elevateErrorCode(err: unknown): ElevateErrorCode | null {
  const msg = err instanceof Error ? err.message : String(err ?? '')
  const code = msg.slice(0, msg.indexOf(':')) as ElevateErrorCode
  return ELEVATE_ERROR_CODES.includes(code) ? code : null
}
