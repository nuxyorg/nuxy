/**
 * Shell commands that can be killed, for check-style tools (PC Health, Network Doctor).
 * Backend only: it needs `core.shell.spawn`.
 */
import type { SpawnHandle } from '@nuxyorg/core'

/** A spawned command is killed after this long, whatever it is (`core.shell` has no timeout). */
export const WATCHDOG_MS = 10_000
/** `sh` exits with 127 when the program does not exist (so does `timeout`). */
export const MISSING_EXIT_CODE = 127

export interface ExecResult {
  /** Exit code; null when killed (watchdog or cancel). */
  code: number | null
  /** stdout and stderr together, as ping and dig print errors on stderr. */
  output: string
  missing: boolean
  timedOut: boolean
  /** Wall time from spawn to exit. */
  ms: number
}

export type Exec = (
  cmd: string,
  args: string[],
  opts?: { timeoutMs?: number }
) => Promise<ExecResult>

export type Spawn = (cmd: string, args: string[]) => SpawnHandle

/**
 * Runs commands with `core.shell.spawn`, so each one can be killed. `sh -c 'exec "$0" "$@"'`
 * only merges stderr into stdout: the program and its arguments are passed as separate
 * arguments, never parsed by the shell.
 */
export function createShellExec(spawn: Spawn, signal: AbortSignal, now = Date.now): Exec {
  return (cmd, args, opts) =>
    new Promise<ExecResult>((resolve) => {
      if (signal.aborted) {
        resolve({ code: null, output: '', missing: false, timedOut: false, ms: 0 })
        return
      }
      let output = ''
      let timedOut = false
      let settled = false
      const started = now()
      const handle = spawn('sh', ['-c', 'exec "$0" "$@" 2>&1', cmd, ...args])
      const kill = () => {
        try {
          handle.kill('SIGKILL')
        } catch {
          /* already gone */
        }
      }
      const onAbort = () => kill()
      const timer = setTimeout(() => {
        timedOut = true
        kill()
      }, opts?.timeoutMs ?? WATCHDOG_MS)
      signal.addEventListener('abort', onAbort, { once: true })
      handle.onData((chunk) => {
        output += chunk
      })
      handle.onClose((code) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        signal.removeEventListener('abort', onAbort)
        resolve({
          code,
          output,
          missing: code === MISSING_EXIT_CODE,
          timedOut,
          ms: now() - started,
        })
      })
    })
}

/** A required program is not installed: the check is skipped and names it. */
export class MissingCommandError extends Error {
  readonly command: string
  constructor(command: string) {
    super(`required: ${command}`)
    this.name = 'MissingCommandError'
    this.command = command
  }
}

/** The result, or a `MissingCommandError` when the program is not installed. */
export function requireCommand(res: ExecResult, command: string): ExecResult {
  if (res.missing) throw new MissingCommandError(command)
  return res
}
