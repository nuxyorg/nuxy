import type { Candidate } from './types.ts'
import { commandPlan, folderSize } from './common.ts'

/** The desktop trash: `gio trash --empty` (the files are gone for good). */
export const trash: Candidate = {
  id: 'trash',
  limitSecs: 20,
  perItem: false,
  async probe(ctx) {
    const dir = `${ctx.home}/.local/share/Trash`
    const bytes = await folderSize(ctx, dir)
    if (bytes === null) return null
    const count = (await ctx.readDir(`${dir}/files`)).length
    return { bytes, detail: { count } }
  },
  plan: (_probe, ctx) => commandPlan('gio', ['trash', '--empty'], {}, ctx),
}
