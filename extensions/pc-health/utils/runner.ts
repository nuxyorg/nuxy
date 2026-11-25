import { CHECK_IDS, type CheckResult, type HealthSettings, type Stage } from '../types.ts'
import { CHECKS, MissingCommandError, type CheckContext, type CheckDef } from './checks.ts'
import type { Exec } from './exec.ts'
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

const order = (id: CheckResult['id']) => CHECK_IDS.indexOf(id)

function abortError(): Error {
  return new DOMException('The run was aborted', 'AbortError')
}

/**
 * Runs checks wave by wave; checks within a wave run in parallel.
 * Missing programs skip; other errors fail the check. Rejects on cancel.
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
    fs: opts.fs,
    exec: opts.exec,
    signal: opts.signal,
    settings: opts.settings,
    home: opts.home,
    elevatedSmart: opts.elevatedSmart,
    now: opts.now,
  })

  async function runOne(def: CheckDef): Promise<void> {
    if (opts.signal.aborted) return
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
        set({
          id: def.id,
          status: 'skipped',
          reason: 'missing',
          details: { missing: err.command },
        })
        return
      }
      const message = err instanceof Error ? err.message : String(err)
      set({ id: def.id, status: 'fail', details: {}, error: message })
    }
  }

  emit()
  for (const wave of WAVES) {
    if (opts.signal.aborted) throw abortError()
    const batch = checks.filter((c) => (wave as readonly Stage[]).includes(c.stage))
    await Promise.all(batch.map((c) => runOne(c)))
  }
  if (opts.signal.aborted) throw abortError()
  return results
}
