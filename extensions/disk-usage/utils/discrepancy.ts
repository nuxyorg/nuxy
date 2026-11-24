// cspell:words memfd
import type { DeletedOpen, GapExplanation, GapReason, Partition } from '../types.ts'

/** A gap smaller than this (and than 5 % of used) is rounding, block sizes, metadata. */
const MIN_GAP_BYTES = 1e9
const MIN_GAP_SHARE = 0.05
const MAX_FILES = 5

/** `lsof -nP -w +L1 -Fpcsn`: files that were deleted while a process holds them open. */
export function parseLsofDeleted(text: string): DeletedOpen[] {
  const out: DeletedOpen[] = []
  let pid = 0
  let command = ''
  let size = 0
  for (const line of text.split('\n')) {
    const tag = line[0]
    const value = line.slice(1)
    if (tag === 'p') {
      pid = Number(value)
      command = ''
    } else if (tag === 'c') command = value
    else if (tag === 'f') size = 0
    else if (tag === 's') size = Number(value) || 0
    else if (tag === 'n') {
      const path = value.replace(/ \(deleted\)$/, '')
      // memfd and similar have no file on disk.
      if (path.startsWith('/') && !path.startsWith('/memfd:')) {
        out.push({ pid, command, bytes: size, path })
      }
    }
  }
  return out
}

/** Snapshots in `snapper list`, without 0 (the current state). */
export function parseSnapperList(text: string): number {
  let n = 0
  for (const line of text.split('\n')) {
    const m = /^\s*(\d+)\s*[|│]/.exec(line)
    if (m && m[1] !== '0') n++
  }
  return n
}

function longestMount(path: string, mounts: readonly string[]): string | null {
  let best: string | null = null
  for (const m of mounts) {
    const under = m === '/' || path === m || path.startsWith(`${m}/`)
    if (under && (best === null || m.length > best.length)) best = m
  }
  return best
}

export interface GapInput {
  partition: Partition
  /** What a `du -x` of the mount point added up to. */
  scannedBytes: number
  /** Snapshot count (btrfs), when a tool could tell. */
  snapshots: { tool: 'snapper'; count: number } | null
  deleted: readonly DeletedOpen[]
  /** Every mount point, to place a deleted file on its filesystem. */
  mounts: readonly string[]
}

/** Why `df` reports more used space than the folders add up to, or null when they agree. */
export function explainGap(input: GapInput): GapExplanation | null {
  const { partition: p, scannedBytes } = input
  const gap = p.used - scannedBytes
  if (gap < Math.max(MIN_GAP_BYTES, p.used * MIN_GAP_SHARE)) return null
  const reasons: GapReason[] = []
  if (p.fstype === 'btrfs') {
    reasons.push(
      input.snapshots
        ? { kind: 'snapshots', tool: input.snapshots.tool, count: input.snapshots.count }
        : { kind: 'snapshots', tool: null, count: null }
    )
  }
  const files = input.deleted
    .filter((f) => longestMount(f.path, input.mounts) === p.target)
    .sort((a, b) => b.bytes - a.bytes)
  const deletedBytes = files.reduce((a, f) => a + f.bytes, 0)
  if (deletedBytes > 0) {
    reasons.push({ kind: 'deleted-open', bytes: deletedBytes, files: files.slice(0, MAX_FILES) })
  }
  if (/^ext[234]$/.test(p.fstype)) {
    const reserved = p.size - p.used - p.avail
    if (reserved > 0) reasons.push({ kind: 'reserved', bytes: reserved })
  }
  if (p.sharedWith.length > 0) reasons.push({ kind: 'shared', mounts: [...p.sharedWith] })
  reasons.push({ kind: 'unreadable' })
  return { usedBytes: p.used, scannedBytes, gapBytes: gap, reasons }
}
