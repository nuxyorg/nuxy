import { CHECK_IDS, type CheckResult, type DoctorSettings, type Stage } from '../types.ts'
import { CHECKS, MissingCommandError, type CheckContext, type CheckDef } from './checks.ts'
import type { Exec } from './exec.ts'
import { readResults } from './results.ts'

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

const order = (id: CheckResult['id']) => CHECK_IDS.indexOf(id)

function abortError(): Error {
  return new DOMException('The run was aborted', 'AbortError')
}

export function randomLabel(): string {
  let s = ''
  while (s.length < 8) s += Math.random().toString(36).slice(2)
  return s.slice(0, 8)
}

/**
 * Runs the checks wave by wave (`WAVES`); the checks of a wave run in parallel (a check
 * waits for its `deps`). A check never crashes the run: a missing program skips it, any other
 * error fails it. Rejects with an AbortError when cancelled.
 */
export async function runChecks(opts: RunChecksOptions): Promise<CheckResult[]> {
  const checks = [...(opts.checks ?? CHECKS)].sort((a, b) => order(a.id) - order(b.id))
  let results: CheckResult[] = checks.map((c) => ({ id: c.id, status: 'running', details: {} }))
  const emit = () => opts.onUpdate?.(results.map((r) => ({ ...r, details: { ...r.details } })))
  const set = (result: CheckResult) => {
    results = results.map((r) => (r.id === result.id ? result : r))
    emit()
  }
  const ctx = (): CheckContext => ({
    exec: opts.exec,
    fetch: opts.fetch,
    signal: opts.signal,
    settings: opts.settings,
    results: readResults(results),
    random: opts.random ?? randomLabel,
    now: opts.now ?? Date.now,
  })

  async function runOne(def: CheckDef): Promise<void> {
    if (opts.signal.aborted) return
    const reason = def.skip?.(readResults(results)) ?? null
    if (reason) {
      set({ id: def.id, status: 'skipped', reason, details: {} })
      return
    }
    try {
      const out = await def.run(ctx())
      if (opts.signal.aborted) return
      set({
        id: def.id,
        status: out.status,
        details: out.details,
        ...(out.reason ? { reason: out.reason } : {}),
      })
    } catch (err) {
      if (opts.signal.aborted) return
      if (err instanceof MissingCommandError) {
        set({ id: def.id, status: 'skipped', reason: 'missing', details: { missing: err.command } })
      } else {
        const error = err instanceof Error ? err.message : String(err)
        set({ id: def.id, status: 'fail', details: {}, error })
      }
    }
  }

  emit()
  for (const wave of WAVES) {
    if (opts.signal.aborted) throw abortError()
    const running = new Map<string, Promise<void>>()
    for (const def of checks.filter((c) => wave.includes(c.stage))) {
      const deps = (def.deps ?? []).map((d) => running.get(d)).filter(Boolean)
      running.set(
        def.id,
        Promise.all(deps).then(() => runOne(def))
      )
    }
    await Promise.all(running.values())
  }
  if (opts.signal.aborted) throw abortError()
  results = reconcile(results)
  emit()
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
