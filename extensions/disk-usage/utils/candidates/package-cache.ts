// cspell:words paccache
import type { Candidate, ProbeResult } from './types.ts'
import { commandPlan, folderSize, missingOf, okText } from './common.ts'
import { parsePaccacheDry } from '../parse-tools.ts'

const LIMIT = 20

type Manager = 'pacman' | 'apt' | 'dnf'

const CLEAN: Record<Manager, { cmd: string; args: string[] }> = {
  pacman: { cmd: 'paccache', args: ['-rk1'] },
  apt: { cmd: 'apt-get', args: ['clean'] },
  dnf: { cmd: 'dnf', args: ['clean', 'packages'] },
}

const FOLDERS: Array<{ manager: Manager; program: string; path: string }> = [
  { manager: 'apt', program: 'apt-get', path: '/var/cache/apt/archives' },
  { manager: 'dnf', program: 'dnf', path: '/var/cache/dnf' },
]

/**
 * The system package cache, cleaned through pkexec: `paccache -rk1` (keeps the newest
 * version of each package), `apt-get clean`, `dnf clean packages`.
 */
export const packageCache: Candidate = {
  id: 'package-cache',
  limitSecs: LIMIT,
  perItem: false,
  async probe(ctx): Promise<ProbeResult | null> {
    if (await ctx.has('paccache')) {
      const out = okText(await ctx.run('env', ['LC_ALL=C', 'paccache', '-dk1'], LIMIT))
      const dry = out === null ? null : parsePaccacheDry(out)
      if (!dry || dry.bytes <= 0) return null
      return { bytes: dry.bytes, detail: { count: dry.count, manager: 'pacman' } }
    }
    if (await ctx.has('pacman')) {
      const bytes = await folderSize(ctx, '/var/cache/pacman/pkg')
      if (bytes === null) return null
      return {
        bytes,
        detail: { manager: 'pacman' },
        missing: missingOf('paccache', 'pacman-contrib'),
      }
    }
    for (const f of FOLDERS) {
      if (!(await ctx.has(f.program))) continue
      const bytes = await folderSize(ctx, f.path)
      return bytes === null ? null : { bytes, detail: { manager: f.manager } }
    }
    return null
  },
  plan: (probe, ctx) => {
    const clean = CLEAN[probe.detail?.manager as Manager]
    if (!clean || probe.missing) return null
    return commandPlan(clean.cmd, clean.args, { elevated: true }, ctx)
  },
}
