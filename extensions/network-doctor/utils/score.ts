import { combineScores, gradeOf, metricScore, type Thresholds } from '../../shared/measure.ts'
import type { CheckResult, HealthScore } from '../types.ts'
import { readResults } from '../../shared/check-runner.ts'
import { LIMITS, SCORE } from './thresholds.ts'

/**
 * Health score, Speed Test's method: connectivity (loss, counted twice), latency, DNS and
 * HTTPS are combined as half mean / half worst, then hygiene deductions (MTU, Wi-Fi signal)
 * are taken off. IPv6 is informational and not scored. Offline is 0.
 */
export function scoreResults(results: readonly CheckResult[]): HealthScore {
  const r = readResults(results)
  const internetDead =
    r.status('internet') === 'fail' &&
    (r.num('internet', 'lossPct') ?? 100) >= 100 &&
    r.status('https') === 'fail'
  if (r.status('interface') === 'fail' || internetDead) return { overall: 0, grade: 'offline' }

  const ran = (id: Parameters<typeof r.status>[0]) =>
    r.status(id) !== undefined && r.status(id) !== 'skipped' && r.status(id) !== 'running'
  const scores: number[] = []
  const add = (v: number | null, t: Thresholds, times = 1) => {
    if (v === null) return
    for (let i = 0; i < times; i++) scores.push(metricScore(v, t))
  }

  const gatewayCounts = ran('gateway') && r.get('gateway')?.reason !== 'ignoresPing'
  if (gatewayCounts) add(r.num('gateway', 'lossPct'), SCORE.gatewayLoss, 2)
  if (ran('internet')) add(r.num('internet', 'lossPct'), SCORE.internetLoss, 2)

  const wifi = r.str('link', 'kind') === 'wifi' || r.str('interface', 'kind') === 'wifi'
  if (gatewayCounts) {
    add(r.num('gateway', 'medianMs'), wifi ? SCORE.gatewayMs.wifi : SCORE.gatewayMs.ethernet)
  }
  if (ran('internet')) add(r.num('internet', 'medianMs'), SCORE.internetMs)
  const jitters = [
    gatewayCounts ? r.num('gateway', 'jitterMs') : null,
    ran('internet') ? r.num('internet', 'jitterMs') : null,
  ].filter((j): j is number => j !== null)
  if (jitters.length > 0) add(Math.max(...jitters), SCORE.jitterMs)

  if (ran('dnsSystem')) {
    // The median of the lookups that answered, scaled by the share that answered.
    const lookups = r.num('dnsSystem', 'lookups') ?? 5
    const answered = 1 - Math.min(lookups, r.num('dnsSystem', 'failures') ?? 0) / lookups
    const ms = r.num('dnsSystem', 'medianMs')
    scores.push(ms === null ? 0 : metricScore(ms, SCORE.dnsMs) * answered)
  }

  if (ran('https')) {
    if (r.str('https', 'error')) scores.push(0)
    else add(r.num('https', 'ms'), SCORE.httpsMs)
  }

  let overall = combineScores(scores) ?? 0
  if (r.status('mtu') === 'fail') overall -= SCORE.deduct.mtuLow
  const signal = r.num('link', 'signal')
  if (wifi && signal !== null) {
    if (signal < LIMITS.link.wifiFailSignal) overall -= SCORE.deduct.wifiWeak
    else if (signal < LIMITS.link.wifiPassSignal) overall -= SCORE.deduct.wifiFair
  }
  overall = Math.max(0, Math.min(100, Math.round(overall)))
  return { overall, grade: gradeOf(overall) }
}
