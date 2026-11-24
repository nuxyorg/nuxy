// cspell:words nsfs binfmt
import type { MountEntry, Partition } from '../types.ts'

/** Filesystems that hold no files of their own (memory, images, overlays). */
const PSEUDO = new Set([
  'tmpfs',
  'devtmpfs',
  'squashfs',
  'overlay',
  'efivarfs',
  'ramfs',
  'proc',
  'sysfs',
  'cgroup2',
  'nsfs',
  'autofs',
  'binfmt_misc',
  'fuse.portal',
  'fuse.gvfsd-fuse',
])

const COLUMNS = '--output=source,fstype,size,used,avail,target'

/** `df` arguments: bytes, fixed columns, no memory filesystems. */
export const DF_ARGS: readonly string[] = [
  '-B1',
  COLUMNS,
  '-x',
  'tmpfs',
  '-x',
  'devtmpfs',
  '-x',
  'squashfs',
  '-x',
  'overlay',
  '-x',
  'efivarfs',
]

/** Local filesystems only (no network mounts that could hang): the glance check. */
export const DF_LOCAL_ARGS: readonly string[] = ['-l', ...DF_ARGS]

/** Parses `df -B1 --output=source,fstype,size,used,avail,target`. */
export function parseDf(text: string): Partition[] {
  const out: Partition[] = []
  for (const line of text.split('\n')) {
    // The mount point is the last column and may contain spaces.
    const m = /^(\S+)\s+(\S+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\/.*)$/.exec(line.trimEnd())
    if (!m) continue
    const [, source, fstype, size, used, avail, target] = m
    if (PSEUDO.has(fstype) || Number(size) === 0) continue
    out.push({
      source,
      fstype,
      size: Number(size),
      used: Number(used),
      avail: Number(avail),
      target,
      sharedWith: [],
    })
  }
  for (const p of out) {
    p.sharedWith = out.filter((o) => o !== p && o.source === p.source).map((o) => o.target)
  }
  return out
}

/** `\040` and friends in `/proc/mounts`. */
function unescapeOctal(s: string): string {
  return s.replace(/\\([0-7]{3})/g, (_, oct: string) => String.fromCharCode(parseInt(oct, 8)))
}

/** Every mount from `/proc/mounts`, including memory filesystems. */
export function parseProcMounts(text: string): MountEntry[] {
  const out: MountEntry[] = []
  for (const line of text.split('\n')) {
    const f = line.split(' ')
    if (f.length < 3 || !f[1]?.startsWith('/')) continue
    out.push({ source: unescapeOctal(f[0]), target: unescapeOctal(f[1]), fstype: f[2] })
  }
  return out
}
