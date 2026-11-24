// cspell:words journalctl
import type { Candidate } from './types.ts'
import { commandPlan, okText } from './common.ts'
import { parseJournalUsage } from '../parse-tools.ts'

const LIMIT = 10

/** systemd journal: `journalctl --vacuum-time=2weeks` through pkexec. */
export const journal: Candidate = {
  id: 'journal',
  limitSecs: LIMIT,
  perItem: false,
  async probe(ctx) {
    if (!(await ctx.has('journalctl'))) return null
    const out = okText(await ctx.run('journalctl', ['--disk-usage'], LIMIT))
    const bytes = out === null ? null : parseJournalUsage(out)
    return bytes ? { bytes } : null
  },
  plan: (_probe, ctx) =>
    commandPlan('journalctl', ['--vacuum-time=2weeks'], { elevated: true }, ctx),
}
