// cspell:words snapper timeshift
import type { Candidate, ProbeResult } from './types.ts'
import { okText } from './common.ts'
import { parseSnapperList } from '../discrepancy.ts'

const LIMIT = 10

/**
 * btrfs snapshots hold old copies of changed files. Removing them loses rollback points,
 * so they are shown with instructions and never removed from here.
 */
export const snapshots: Candidate = {
  id: 'snapshots',
  limitSecs: LIMIT,
  perItem: false,
  async probe(ctx): Promise<ProbeResult | null> {
    if (await ctx.has('snapper')) {
      const out = okText(await ctx.run('snapper', ['list'], LIMIT))
      const count = out === null ? 0 : parseSnapperList(out)
      return count > 0 ? { bytes: 0, detail: { count, tool: 'snapper' } } : null
    }
    if (await ctx.has('timeshift')) return { bytes: 0, detail: { tool: 'timeshift' } }
    return null
  },
  plan: (probe) => ({
    kind: 'info',
    display:
      probe.detail?.tool === 'timeshift'
        ? 'sudo timeshift --list; sudo timeshift --delete'
        : 'snapper list; sudo snapper delete <number>',
  }),
}
