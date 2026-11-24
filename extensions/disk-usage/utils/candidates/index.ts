import type { Candidate } from './types.ts'
import { trash } from './trash.ts'
import { userCaches } from './user-caches.ts'
import { nodeModules } from './node-modules.ts'
import { rustTarget } from './rust-target.ts'
import { pnpmStore } from './pnpm.ts'
import {
  bunCache,
  cargoRegistry,
  goModcache,
  gradleCache,
  npmCache,
  pipCache,
  yarnCache,
} from './tool-caches.ts'
import { oldDownloads } from './old-downloads.ts'
import { journal } from './journal.ts'
import { coredumps } from './coredumps.ts'
import { flatpak } from './flatpak.ts'
import { docker } from './docker.ts'
import { packageCache } from './package-cache.ts'
import { snapshots } from './snapshots.ts'

/** Every reclaimable-space plugin, in display order (ties by size). */
export const CANDIDATES: readonly Candidate[] = [
  trash,
  userCaches,
  nodeModules,
  rustTarget,
  pnpmStore,
  npmCache,
  yarnCache,
  bunCache,
  cargoRegistry,
  goModcache,
  pipCache,
  gradleCache,
  oldDownloads,
  journal,
  coredumps,
  flatpak,
  docker,
  packageCache,
  snapshots,
]

const BY_ID = new Map(CANDIDATES.map((c) => [c.id as string, c]))

export function candidateById(id: string): Candidate | null {
  return BY_ID.get(id) ?? null
}
