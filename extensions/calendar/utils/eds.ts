// cspell:words prefs rrule rrggbb gobject caldav neighbour colours colour freqs
import type { EdsErrorCode, EdsResult } from '../types.ts'
import { EDS_SCRIPT } from './eds-script.ts'

export type ExecFn = (
  cmd: string,
  args: string[],
  opts?: { maxBuffer?: number }
) => Promise<{ stdout: string; stderr?: string; code: number }>

/**
 * Packages the user needs for EDS access, as a Package Manager query: the
 * comma-separated list shows every package (spaces would AND-search them).
 */
export const EDS_PACKAGES = 'evolution-data-server, python-gobject'

export class EdsFailure extends Error {
  constructor(
    readonly code: EdsErrorCode,
    message?: string
  ) {
    super(message || code)
    this.name = 'EdsFailure'
  }
}

/** argv for one bridge call: `python3 -I -c <script> <cmd> ...args` (positional, never interpolated). */
export function edsArgs(cmd: string, args: string[] = []): string[] {
  return ['-I', '-c', EDS_SCRIPT, cmd, ...args]
}

/**
 * Runs one `eds.py` command and unwraps its JSON envelope.
 *
 * @throws EdsFailure — `missing-deps` when python3/gi/EDS are not installed.
 */
export async function runEds<T>(exec: ExecFn, cmd: string, args: string[] = []): Promise<T> {
  let res: Awaited<ReturnType<ExecFn>>
  try {
    res = await exec('python3', edsArgs(cmd, args), { maxBuffer: 16 * 1024 * 1024 })
  } catch (err) {
    if ((err as { code?: string })?.code === 'ENOENT') {
      throw new EdsFailure('missing-deps', 'python3 not found')
    }
    throw new EdsFailure('unknown', err instanceof Error ? err.message : String(err))
  }
  const line = res.stdout.trim().split('\n').pop() ?? ''
  let parsed: EdsResult<T>
  try {
    parsed = JSON.parse(line) as EdsResult<T>
  } catch {
    throw new EdsFailure('unknown', res.stderr?.trim() || `eds exited with code ${res.code}`)
  }
  if (!parsed.ok) throw new EdsFailure(parsed.error, parsed.message)
  return parsed.data
}
