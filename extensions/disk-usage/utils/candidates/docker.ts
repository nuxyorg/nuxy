import type { Candidate } from './types.ts'
import { commandPlan } from './common.ts'
import { parseDockerDf } from '../parse-tools.ts'

const LIMIT = 20
const PRUNE_SECS = 600

/**
 * Docker: `docker system prune -f` (stopped containers, dangling images, build cache).
 * `-a` (every image no container uses) is the separate, stronger plan.
 */
export const docker: Candidate = {
  id: 'docker',
  limitSecs: LIMIT,
  perItem: false,
  async probe(ctx) {
    if (!(await ctx.has('docker'))) return null
    const r = await ctx.run('docker', ['system', 'df', '--format', '{{json .}}'], LIMIT)
    if (!r.ok) return null
    if (r.code !== 0) {
      // In the docker group or not: a refused socket is worth saying; no daemon is not.
      return /permission denied/i.test(r.stderr) ? { bytes: 0, error: 'permission' } : null
    }
    const df = parseDockerDf(r.stdout)
    const bytes = df.containers.reclaimable + df.buildCache.reclaimable
    const allBytes = bytes + df.images.reclaimable
    if (allBytes <= 0) return null
    return { bytes, detail: { allBytes } }
  },
  plan: (probe, ctx) =>
    probe.error
      ? null
      : commandPlan('docker', ['system', 'prune', '-f'], { limitSecs: PRUNE_SECS }, ctx),
  altPlan: (probe, ctx) =>
    probe.error
      ? null
      : commandPlan('docker', ['system', 'prune', '-a', '-f'], { limitSecs: PRUNE_SECS }, ctx),
}
