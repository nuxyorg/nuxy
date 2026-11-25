import type { SpawnHandle } from '@nuxyorg/core'

/** A spawned command is killed after this long (`core.shell` has no timeout). */
export const WATCHDOG_MS = 10_000
/** `sh` / `timeout` exit with 127 when the program does not exist. */
export const MISSING_EXIT_CODE = 127

export interface ExecResult {
  code: number | null
  output: string
  missing: boolean
  timedOut: boolean
  ms: number
}

export type Exec = (
  cmd: string,
  args: string[],
  opts?: { timeoutMs?: number }
) => Promise<ExecResult>

export type Spawn = (cmd: string, args: string[]) => SpawnHandle

/**
 * Runs commands with `core.shell.spawn` so each one can be killed.
 * `sh -c 'exec "$0" "$@"'` merges stderr into stdout without shell-parsing args.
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
