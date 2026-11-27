import { combineScores, gradeOf } from '../../shared/measure.ts'
import type { CheckResult, HealthScore } from '../types.ts'
import { readResults } from '../../shared/check-runner.ts'

const SCORE_OF: Record<'pass' | 'warn' | 'fail', number> = {
  pass: 100,
  warn: 55,
  fail: 10,
}

/**
 * Half mean / half worst across checks that ran (skip/running ignored).
 * Critical fails (drives, raid, ecc, thermals) are weighted twice.
 */
export function scoreResults(results: readonly CheckResult[]): HealthScore {
  const r = readResults(results)
  const scores: number[] = []
  const heavy = new Set(['drives', 'raid', 'ecc', 'thermals'])

  for (const id of [
    'thermals',
    'fans',
    'battery',
    'drives',
    'capacity',
    'raid',
    'ecc',
    'hardwareErrors',
    'firmware',
  ] as const) {
    const st = r.status(id)
    if (!st || st === 'skipped' || st === 'running') continue
    const s = SCORE_OF[st === 'pass' || st === 'warn' || st === 'fail' ? st : 'fail']
    scores.push(s)
    if (heavy.has(id) && st === 'fail') scores.push(s)
  }

  if (scores.length === 0) return { overall: 100, grade: 'great' }
  const overall = Math.max(0, Math.min(100, combineScores(scores) ?? 0))
  return { overall, grade: gradeOf(overall) }
}
