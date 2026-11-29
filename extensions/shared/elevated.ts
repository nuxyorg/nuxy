import type { CoreContext } from '@nuxyorg/extension-sdk'
import { elevateErrorCode } from '@nuxyorg/core'

/** Result of an admin command, shaped like the `run()` helpers of the tools that use it. */
export type ElevatedRun =
  | { ok: true; code: number; stdout: string; stderr: string }
  | { ok: false; /** Program name that is not installed. */ missing: string }

/**
 * Runs `cmd args` as root through `core.elevate` (needs the `elevate` permission).
 * While an admin session is open (Admin Session tool) nothing is asked; otherwise
 * pkexec asks for the password as before. Exit codes keep pkexec's meaning:
 * 126 = dialog dismissed, 127 = not authorized, 124 = time limit.
 */
export async function runElevated(
  core: CoreContext,
  cmd: string,
  args: string[],
  timeoutSecs: number
): Promise<ElevatedRun> {
  try {
    const res = await core.elevate.run({ cmd, args, timeoutSecs })
    if (res.viaSession && res.code === 127 && /ENOENT/.test(res.stderr)) {
      return { ok: false, missing: cmd.slice(cmd.lastIndexOf('/') + 1) }
    }
    return {
      ok: true,
      code: res.timedOut ? 124 : res.code,
      stdout: res.stdout,
      stderr: res.stderr,
    }
  } catch (err) {
    if (elevateErrorCode(err) === 'unavailable') return { ok: false, missing: 'pkexec' }
    return {
      ok: true,
      code: 1,
      stdout: '',
      stderr: err instanceof Error ? err.message : String(err),
    }
  }
}

/** Splits a `pkexec <program> <args…>` command into the program and its arguments. */
export function unwrapPkexec(command: { cmd: string; args: string[] }): {
  cmd: string
  args: string[]
} {
  return { cmd: command.args[0] ?? '', args: command.args.slice(1) }
}
