// cspell:words coredump
import type { Candidate } from './types.ts'
import { commandPlan, folderSize } from './common.ts'

const DIR = '/var/lib/systemd/coredump'

/** systemd coredumps: crash data, removed through pkexec. */
export const coredumps: Candidate = {
  id: 'coredumps',
  limitSecs: 10,
  perItem: false,
  async probe(ctx) {
    const bytes = await folderSize(ctx, DIR)
    if (bytes === null) return null
    const count = (await ctx.readDir(DIR)).filter((e) => !e.isDir).length
    return { bytes, detail: { count } }
  },
  plan: (_probe, ctx) =>
    commandPlan(
      'find',
      [DIR, '-mindepth', '1', '-maxdepth', '1', '-type', 'f', '-name', 'core.*', '-delete'],
      { elevated: true },
      ctx
    ),
}
