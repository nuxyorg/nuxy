// cspell:words cacache modcache
import type { CandidateId } from '../../types.ts'
import type { Candidate } from './types.ts'
import { commandPlan, folderSize, missingOf, trashPlan } from './common.ts'

/** A download cache its tool can clean (`npm cache clean --force`, …). */
function toolCache(
  id: CandidateId,
  folder: string,
  program: string,
  pkg: string,
  args: string[]
): Candidate {
  return {
    id,
    limitSecs: 20,
    perItem: false,
    async probe(ctx) {
      const path = `${ctx.home}/${folder}`
      const bytes = await folderSize(ctx, path)
      if (bytes === null) return null
      if (!(await ctx.has(program)))
        return { bytes, paths: [path], missing: missingOf(program, pkg) }
      return { bytes, paths: [path] }
    },
    plan: (probe, ctx) =>
      probe.missing ? null : commandPlan(program, args, { limitSecs: 300 }, ctx),
  }
}

/** A cache with no clean command of its own: the folder goes to the trash. */
function trashedCache(id: CandidateId, folder: string): Candidate {
  return {
    id,
    limitSecs: 20,
    perItem: false,
    async probe(ctx) {
      const path = `${ctx.home}/${folder}`
      const bytes = await folderSize(ctx, path)
      return bytes === null ? null : { bytes, paths: [path] }
    },
    plan: (probe) => trashPlan(probe.paths ?? []),
  }
}

export const npmCache = toolCache('npm-cache', '.npm/_cacache', 'npm', 'npm', [
  'cache',
  'clean',
  '--force',
])
export const yarnCache = toolCache('yarn-cache', '.cache/yarn', 'yarn', 'yarn', ['cache', 'clean'])
export const bunCache = toolCache('bun-cache', '.bun/install/cache', 'bun', 'bun', [
  'pm',
  'cache',
  'rm',
])
export const goModcache = toolCache('go-modcache', 'go/pkg/mod', 'go', 'go', ['clean', '-modcache'])
export const pipCache = toolCache('pip-cache', '.cache/pip', 'pip', 'python-pip', [
  'cache',
  'purge',
])
export const cargoRegistry = trashedCache('cargo-registry', '.cargo/registry')
export const gradleCache = trashedCache('gradle-cache', '.gradle/caches')
