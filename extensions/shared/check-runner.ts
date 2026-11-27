/**
 * Staged check runner shared by the check-style tools (PC Health, Network Doctor): checks run
 * wave by wave, the checks of one wave in parallel, and a check never crashes the run.
 * No host APIs: commands reach the checks through the context the tool builds.
 */
import { MissingCommandError } from './shell-exec.ts'

export type CheckStatus = 'running' | 'pass' | 'warn' | 'fail' | 'skipped'
export type DetailValue = string | number | boolean | null

/** What every tool's check result has; tools add their own fields (readings, drives…). */
export interface CheckResultBase<Id extends string = string, Reason extends string = string> {
  id: Id
  status: CheckStatus
  /** Raw values; the frontend turns them into localized text. */
  details: Record<string, DetailValue>
  reason?: Reason
  /** Unexpected failure of the check itself. */
  error?: string
}

/** What a check's `run` gives back: its result without the id and with a final status. */
export type CheckOutcomeOf<R extends CheckResultBase> = Omit<R, 'id' | 'status' | 'error'> & {
  status: Exclude<CheckStatus, 'running'>
}

/** Read access to a run's results by check id. */
export interface Results<R extends CheckResultBase> {
  get(id: R['id']): R | undefined
  status(id: R['id']): CheckStatus | undefined
  num(id: R['id'], key: string): number | null
  str(id: R['id'], key: string): string | null
  detail(id: R['id'], key: string): DetailValue | undefined
}

export function readResults<R extends CheckResultBase>(results: readonly R[]): Results<R> {
  const byId = new Map<R['id'], R>(results.map((r) => [r.id, r]))
  const detail = (id: R['id'], key: string) => byId.get(id)?.details[key]
  return {
    get: (id) => byId.get(id),
    status: (id) => byId.get(id)?.status,
    detail,
    num: (id, key) => {
      const v = detail(id, key)
      return typeof v === 'number' && Number.isFinite(v) ? v : null
    },
    str: (id, key) => {
      const v = detail(id, key)
      return typeof v === 'string' && v ? v : null
    },
  }
}

export interface CheckDefBase<R extends CheckResultBase, Stage extends string, Ctx> {
  id: R['id']
  stage: Stage
  /** Checks of the same stage this one waits for. */
  deps?: R['id'][]
  /** A reason to skip the check, from the results so far. */
  skip?: (results: Results<R>) => NonNullable<R['reason']> | null
  run: (ctx: Ctx) => Promise<CheckOutcomeOf<R>>
}

export interface RunCheckWavesOptions<R extends CheckResultBase, Stage extends string, Ctx> {
  checks: readonly CheckDefBase<R, Stage, Ctx>[]
  /** Display order of the results. */
  order: readonly R['id'][]
  waves: readonly (readonly Stage[])[]
  signal: AbortSignal
  /** The context a check runs with, given the results so far. */
  context: (results: R[]) => Ctx
  /** Called with a fresh copy of all results whenever one changes. */
  onUpdate?: (results: R[]) => void
}

function abortError(): Error {
  return new DOMException('The run was aborted', 'AbortError')
}

/** Outcome fields beyond status and details, without empty ones (no `reason: undefined`). */
function extras(out: object): Record<string, unknown> {
  const rest: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(out)) {
    if (key === 'status' || key === 'details') continue
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value) && value.length === 0) continue
    rest[key] = value
  }
  return rest
}

/**
 * Runs the checks wave by wave; the checks of a wave run in parallel (a check waits for its
 * `deps`). A missing program skips a check, any other error fails it. Rejects with an
 * AbortError when cancelled.
 */
export async function runCheckWaves<R extends CheckResultBase, Stage extends string, Ctx>(
  opts: RunCheckWavesOptions<R, Stage, Ctx>
): Promise<R[]> {
  const order = (id: R['id']) => opts.order.indexOf(id)
  const checks = [...opts.checks].sort((a, b) => order(a.id) - order(b.id))
  let results = checks.map((c) => ({ id: c.id, status: 'running', details: {} }) as unknown as R)
  const emit = () => opts.onUpdate?.(results.map((r) => ({ ...r, details: { ...r.details } })))
  const set = (result: R) => {
    results = results.map((r) => (r.id === result.id ? result : r))
    emit()
  }

  async function runOne(def: CheckDefBase<R, Stage, Ctx>): Promise<void> {
    if (opts.signal.aborted) return
    const reason = def.skip?.(readResults(results)) ?? null
    if (reason) {
      set({ id: def.id, status: 'skipped', reason, details: {} } as unknown as R)
      return
    }
    try {
      const out = await def.run(opts.context(results))
      if (opts.signal.aborted) return
      set({ id: def.id, status: out.status, details: out.details, ...extras(out) } as unknown as R)
    } catch (err) {
      if (opts.signal.aborted) return
      if (err instanceof MissingCommandError) {
        set({
          id: def.id,
          status: 'skipped',
          reason: 'missing',
          details: { missing: err.command },
        } as unknown as R)
      } else {
        const error = err instanceof Error ? err.message : String(err)
        set({ id: def.id, status: 'fail', details: {}, error } as unknown as R)
      }
    }
  }

  emit()
  for (const wave of opts.waves) {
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
  return results
}

/** A cancelled run's results: the checks still running are skipped as `cancelled`. */
export function markCancelled<R extends CheckResultBase>(results: readonly R[]): R[] {
  return results.map((r) =>
    r.status === 'running' ? { ...r, status: 'skipped', reason: 'cancelled' } : r
  )
}
