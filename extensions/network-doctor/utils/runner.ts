import { readResults, runCheckWaves } from '../../shared/check-runner.ts'
import type { Exec } from '../../shared/shell-exec.ts'
import { CHECK_IDS, type CheckResult, type DoctorSettings, type Stage } from '../types.ts'
import { CHECKS, type CheckContext, type CheckDef } from './checks.ts'

/**
 * Stages run in waves: the local checks first (everything needs the interface), then the
 * router, DNS and internet stages together (so the two 4-second pings overlap), then the
 * MTU search, which needs the internet check.
 */
export const WAVES: readonly (readonly Stage[])[] = [
  ['local'],
  ['router', 'dns', 'internet'],
  ['path'],
]

export interface RunChecksOptions {
  exec: Exec
  fetch: typeof fetch
  signal: AbortSignal
  settings: DoctorSettings
  /** Called with a fresh copy of all results whenever one changes. */
  onUpdate?: (results: CheckResult[]) => void
  checks?: CheckDef[]
  random?: () => string
  now?: () => number
}

export function randomLabel(): string {
  let s = ''
  while (s.length < 8) s += Math.random().toString(36).slice(2)
  return s.slice(0, 8)
}

/**
 * Runs the checks wave by wave (`WAVES`, see `runCheckWaves`), then applies `reconcile`.
 * Rejects with an AbortError when cancelled.
 */
export async function runChecks(opts: RunChecksOptions): Promise<CheckResult[]> {
  const raw = await runCheckWaves<CheckResult, Stage, CheckContext>({
    checks: opts.checks ?? CHECKS,
    order: CHECK_IDS,
    waves: WAVES,
    signal: opts.signal,
    onUpdate: opts.onUpdate,
    context: (results) => ({
      exec: opts.exec,
      fetch: opts.fetch,
      signal: opts.signal,
      settings: opts.settings,
      results: readResults(results),
      random: opts.random ?? randomLabel,
      now: opts.now ?? Date.now,
    }),
  })
  const results = reconcile(raw)
  opts.onUpdate?.(results.map((r) => ({ ...r, details: { ...r.details } })))
  return results
}

/**
 * Corrections that need the whole run: a router that answers no ping while the internet
 * works simply ignores ping, which is not a fault.
 */
export function reconcile(results: CheckResult[]): CheckResult[] {
  const r = readResults(results)
  const internetWorks = r.status('internet') === 'pass' || r.status('internet') === 'warn'
  return results.map((x) =>
    x.id === 'gateway' && x.status === 'fail' && r.num('gateway', 'received') === 0 && internetWorks
      ? { ...x, status: 'pass', reason: 'ignoresPing' }
      : x
  )
}
