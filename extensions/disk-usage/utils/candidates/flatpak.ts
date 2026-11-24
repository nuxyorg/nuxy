import type { Candidate } from './types.ts'
import { bySize, commandPlan, okText, sum } from './common.ts'
import { parseFlatpakAppRuntimes, parseFlatpakSizes } from '../parse-tools.ts'

const LIMIT = 20

/**
 * Flatpak runtimes no installed app uses. Only platforms are counted (GL drivers, SDKs
 * and other extensions follow their own rules), so the number is an estimate:
 * `flatpak uninstall --unused` itself decides what goes.
 */
export const flatpak: Candidate = {
  id: 'flatpak',
  limitSecs: LIMIT,
  perItem: false,
  async probe(ctx) {
    if (!(await ctx.has('flatpak'))) return null
    const list = (args: string[]) => ctx.run('env', ['LC_ALL=C', 'flatpak', 'list', ...args], LIMIT)
    const runtimes = okText(await list(['--runtime', '--columns=ref,size']))
    if (runtimes === null) return null
    const apps = okText(await list(['--app', '--columns=application,runtime']))
    if (apps === null) return null
    const used = parseFlatpakAppRuntimes(apps)
    const items = bySize(
      [...parseFlatpakSizes(runtimes)]
        .filter(([ref]) => ref.split('/')[0].endsWith('.Platform') && !used.has(ref))
        .map(([ref, bytes]) => ({ id: ref, label: ref, bytes }))
    )
    if (items.length === 0) return null
    return { bytes: sum(items), items, detail: { count: items.length } }
  },
  plan: (_probe, ctx) =>
    commandPlan('flatpak', ['uninstall', '--unused', '-y'], { limitSecs: 600 }, ctx),
}
