import type { Candidate } from './types.ts'
import { commandPlan, folderSize, okText } from './common.ts'

const LIMIT = 20

/** The pnpm store: `pnpm store prune` removes only packages no project references. */
export const pnpmStore: Candidate = {
  id: 'pnpm-store',
  limitSecs: LIMIT,
  perItem: false,
  async probe(ctx) {
    if (!(await ctx.has('pnpm'))) return null
    const out = okText(await ctx.run('pnpm', ['store', 'path'], LIMIT))
    const path = out?.trim().split('\n').pop()?.trim() ?? ''
    if (!path.startsWith('/')) return null
    const bytes = await folderSize(ctx, path)
    return bytes === null ? null : { bytes, paths: [path] }
  },
  plan: (_probe, ctx) => commandPlan('pnpm', ['store', 'prune'], { limitSecs: 300 }, ctx),
}
