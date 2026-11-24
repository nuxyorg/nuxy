import type { Candidate } from './types.ts'
import { chosenPaths, sizedItems, sum, tilde, trashPlan } from './common.ts'
import { PROJECT_SCAN_SECS } from '../projects.ts'

/** Rust `target/` folders of stale crates (only next to a `Cargo.toml`): a full rebuild. */
export const rustTarget: Candidate = {
  id: 'rust-target',
  limitSecs: PROJECT_SCAN_SECS,
  perItem: true,
  async probe(ctx) {
    const dirs = await ctx.projects()
    if (!dirs || dirs.targets.length === 0) return null
    const crates = await Promise.all(
      dirs.targets.map(async (d) => ((await ctx.exists(`${d.project}/Cargo.toml`)) ? d : null))
    )
    const items = await sizedItems(
      ctx,
      crates
        .filter((d) => d !== null)
        .map((d) => ({ path: d.path, label: tilde(ctx.home, d.project), mtimeMs: d.newestMs }))
    )
    if (items.length === 0) return null
    return { bytes: sum(items), items, detail: { count: items.length, days: ctx.staleDays } }
  },
  plan: (probe, _ctx, items) => trashPlan(chosenPaths(probe, items)),
}
