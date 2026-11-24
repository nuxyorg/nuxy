import type { Candidate } from './types.ts'
import { baseName, chosenPaths, sizedItems, sum, trashPlan } from './common.ts'
import { parseFindMtimes } from '../parse-find.ts'

const LIMIT = 20

/** Top-level entries of `~/Downloads` older than `oldDownloadsDays`, reviewed one by one. */
export const oldDownloads: Candidate = {
  id: 'old-downloads',
  limitSecs: LIMIT,
  perItem: true,
  async probe(ctx) {
    const dir = `${ctx.home}/Downloads`
    if (!(await ctx.exists(dir))) return null
    const r = await ctx.run(
      'find',
      [
        dir,
        '-mindepth',
        '1',
        '-maxdepth',
        '1',
        '-mtime',
        `+${ctx.oldDownloadsDays}`,
        '-printf',
        '%T@\\t%p\\0',
      ],
      LIMIT
    )
    if (!r.ok || (r.code !== 0 && r.code !== 1)) return null
    const found = parseFindMtimes(r.stdout)
    const items = await sizedItems(
      ctx,
      found.map((f) => ({ path: f.path, label: baseName(f.path), mtimeMs: f.mtimeMs }))
    )
    if (items.length === 0) return null
    return { bytes: sum(items), items, detail: { count: items.length, days: ctx.oldDownloadsDays } }
  },
  plan: (probe, _ctx, items) => trashPlan(chosenPaths(probe, items)),
}
