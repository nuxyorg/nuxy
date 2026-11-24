import type { Candidate } from './types.ts'
import { MIN_BYTES, chosenPaths, sizedItems, sum, trashPlan } from './common.ts'

/** Caches with a candidate of their own, and Nuxy's own. */
const SKIP = new Set(['pip', 'yarn', 'nuxy'])

/** `~/.cache/<app>`, one item per app: moved to the trash, rebuilt by the app. */
export const userCaches: Candidate = {
  id: 'user-caches',
  limitSecs: 30,
  perItem: true,
  async probe(ctx) {
    const root = `${ctx.home}/.cache`
    const dirs = (await ctx.readDir(root)).filter((e) => e.isDir && !SKIP.has(e.name))
    const items = (
      await sizedItems(
        ctx,
        dirs.map((e) => ({ path: `${root}/${e.name}`, label: e.name }))
      )
    ).filter((i) => i.bytes >= MIN_BYTES)
    if (items.length === 0) return null
    return { bytes: sum(items), items, detail: { count: items.length } }
  },
  plan: (probe, _ctx, items) => trashPlan(chosenPaths(probe, items)),
}
