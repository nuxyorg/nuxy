import { runCheckWaves } from '../../shared/check-runner.ts'
import type { Exec } from '../../shared/shell-exec.ts'
import { CHECK_IDS, type CheckResult, type HealthSettings, type Stage } from '../types.ts'
import { CHECKS, type CheckContext, type CheckDef } from './checks.ts'
import type { HealthFs } from './fs-scan.ts'

export const WAVES: readonly (readonly Stage[])[] = [['sensors'], ['storage'], ['system']]

export interface RunChecksOptions {
  fs: HealthFs
  exec: Exec
  signal: AbortSignal
  settings: HealthSettings
  home: string
  elevatedSmart?: boolean
  onUpdate?: (results: CheckResult[]) => void
  checks?: CheckDef[]
  now?: () => number
}

/**
 * Runs checks wave by wave; checks within a wave run in parallel.
 * Missing programs skip; other errors fail the check. Rejects on cancel.
 */
export function runChecks(opts: RunChecksOptions): Promise<CheckResult[]> {
  return runCheckWaves<CheckResult, Stage, CheckContext>({
    checks: opts.checks ?? CHECKS,
    order: CHECK_IDS,
    waves: WAVES,
    signal: opts.signal,
    onUpdate: opts.onUpdate,
    context: () => ({
      fs: opts.fs,
      exec: opts.exec,
      signal: opts.signal,
      settings: opts.settings,
      home: opts.home,
      elevatedSmart: opts.elevatedSmart,
      now: opts.now,
    }),
  })
}
