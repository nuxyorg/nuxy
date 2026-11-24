import type { Candidate } from './types.ts'
import { chosenPaths, sizedItems, sum, tilde, trashPlan } from './common.ts'
import { PROJECT_SCAN_SECS } from '../projects.ts'

/** `node_modules` of projects untouched for `staleDays`: `pnpm install` brings them back. */
export const nodeModules: Candidate = {
  id: 'node-modules',
  limitSecs: PROJECT_SCAN_SECS,
  perItem: true,
  async probe(ctx) {
    const dirs = await ctx.projects()
    if (!dirs || dirs.nodeModules.length === 0) return null
    const items = await sizedItems(
      ctx,
      dirs.nodeModules.map((d) => ({
        path: d.path,
        label: tilde(ctx.home, d.project),
        mtimeMs: d.newestMs,
      }))
    )
    if (items.length === 0) return null
    return { bytes: sum(items), items, detail: { count: items.length, days: ctx.staleDays } }
  },
  plan: (probe, _ctx, items) => trashPlan(chosenPaths(probe, items)),
}
