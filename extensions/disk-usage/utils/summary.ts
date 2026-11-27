import type { DiagGrade, DiagSummary } from '../../shared/diag-summary.ts'
import type { Partition } from '../types.ts'
import { formatBytes, usedPct, usedShare } from './format.ts'
import { EXT_ID } from './ipc.ts'

type Translate = (key: string, params?: Record<string, string | number>) => string

/** Removable media and runtime mounts are not the user's to clean up. */
export const isWatched = (p: Partition): boolean =>
  !p.target.startsWith('/run/') && !p.target.startsWith('/media/') && p.fstype !== 'vfat'

/** Fill level as a grade (PC Health warns at 90 % by default). */
function gradeOfShare(share: number): DiagGrade {
  if (share >= 0.95) return 'poor'
  if (share >= 0.9) return 'average'
  if (share >= 0.8) return 'good'
  return 'great'
}

/**
 * Answer to `diagSummary`: the fullest watched partition and what the last cleanup probe
 * found reclaimable. No score: a fill level is not a quality score.
 */
export function diskSummary(input: {
  partitions: readonly Partition[]
  /** Bytes the last probe found reclaimable (runnable plans only). */
  reclaimBytes: number
  /** When the partitions were read. */
  at: number
  running: boolean
  t: Translate
}): DiagSummary {
  const { t } = input
  const base = { toolId: EXT_ID, title: t('hub.title'), running: input.running, score: null }
  const fullest = input.partitions.filter(isWatched).sort((a, b) => usedShare(b) - usedShare(a))[0]
  if (!fullest) return { ...base, headline: null, grade: null, finishedAt: null }

  const share = usedShare(fullest)
  const params = {
    mount: fullest.target,
    pct: usedPct(fullest),
    free: formatBytes(fullest.avail),
  }
  const headline =
    input.reclaimBytes > 0
      ? t('hub.headlineReclaim', { ...params, reclaim: formatBytes(input.reclaimBytes) })
      : t('hub.headline', params)
  return { ...base, headline, grade: gradeOfShare(share), finishedAt: input.at }
}
