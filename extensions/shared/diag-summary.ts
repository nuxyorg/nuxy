/**
 * The diagnostic summary contract: Network Doctor, Speed Test and Disk Usage each answer
 * `diagSummary` (public channel) with their last result, so PC Health can list them as a hub.
 * Each tool stays standalone; the hub only reads, it never starts a run.
 * No host imports: the caller passes `core.extensions.invoke` in.
 */
import type { Grade } from './measure.ts'

export const DIAG_SUMMARY_CHANNEL = 'diagSummary'
/** A tool that does not answer within this long is left out of the hub. */
export const SUMMARY_TIMEOUT_MS = 3000

export type DiagGrade = Grade | 'offline'
const GRADES: readonly DiagGrade[] = ['great', 'good', 'average', 'poor', 'offline']

export interface DiagSummary {
  /** Manifest id of the tool that answered (the hub opens it). */
  toolId: string
  /** The tool's name, in the user's language. */
  title: string
  /** One sentence about the last result, in the user's language; null when never run. */
  headline: string | null
  /** 0…100, or null when the tool has no score or never ran. */
  score: number | null
  grade: DiagGrade | null
  running: boolean
  /** Epoch ms of the result the headline is about. */
  finishedAt: number | null
}

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object'
const nullable = (v: unknown, ok: (v: unknown) => boolean) => v === null || ok(v)
const isNum = (v: unknown) => typeof v === 'number' && Number.isFinite(v)

/** A valid summary, or null. Accepts the broker's `{ success, data }` wrapper too. */
export function parseDiagSummary(raw: unknown): DiagSummary | null {
  let x = raw
  if (isObj(x) && 'success' in x) x = x.success === true ? x.data : null
  if (!isObj(x)) return null
  if (typeof x.toolId !== 'string' || !x.toolId) return null
  if (typeof x.title !== 'string' || !x.title) return null
  if (!nullable(x.headline, (v) => typeof v === 'string')) return null
  if (!nullable(x.score, isNum)) return null
  if (!nullable(x.grade, (v) => GRADES.includes(v as DiagGrade))) return null
  if (typeof x.running !== 'boolean') return null
  if (!nullable(x.finishedAt, isNum)) return null
  return {
    toolId: x.toolId,
    title: x.title,
    headline: x.headline as string | null,
    score: x.score === null ? null : Math.max(0, Math.min(100, Math.round(x.score as number))),
    grade: x.grade as DiagGrade | null,
    running: x.running,
    finishedAt: x.finishedAt as number | null,
  }
}

type Invoke = (targetId: string, channel: string, payload?: unknown) => Promise<unknown>

/**
 * Asks each tool for its summary, in order. Tools that are not installed, fail, answer
 * badly or too slowly are left out.
 */
export async function collectSummaries(
  invoke: Invoke,
  toolIds: readonly string[]
): Promise<DiagSummary[]> {
  const ask = async (id: string): Promise<DiagSummary | null> => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), SUMMARY_TIMEOUT_MS)
    })
    try {
      const raw = await Promise.race([invoke(id, DIAG_SUMMARY_CHANNEL, {}), timeout])
      const summary = parseDiagSummary(raw)
      return summary?.toolId === id ? summary : null
    } catch {
      return null
    } finally {
      clearTimeout(timer)
    }
  }
  const all = await Promise.all(toolIds.map(ask))
  return all.filter((s): s is DiagSummary => s !== null)
}
