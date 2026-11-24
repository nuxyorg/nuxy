import type { DiskCounters } from '../types.ts'

/** Physical disks; partitions (`sda1`, `nvme0n1p2`), `loop`, `zram`, `dm-`, `md` are hidden. */
const WHOLE_DISK = /^(?:[shv]d[a-z]+|xvd[a-z]+|nvme\d+n\d+|mmcblk\d+)$/

export function isWholeDisk(name: string): boolean {
  return WHOLE_DISK.test(name)
}

/**
 * `/proc/diskstats` → counters of whole disks. Fields after the name: reads, reads merged,
 * sectors read, ms reading, writes, writes merged, sectors written, ms writing, in flight,
 * ms doing I/O, … (a sector is always 512 bytes here).
 */
export function parseDiskstats(text: string): DiskCounters[] {
  const out: DiskCounters[] = []
  for (const line of text.split('\n')) {
    const p = line.trim().split(/\s+/)
    if (p.length < 14 || !isWholeDisk(p[2])) continue
    out.push({
      name: p[2],
      readSectors: Number(p[5]) || 0,
      writeSectors: Number(p[9]) || 0,
      ioMs: Number(p[12]) || 0,
    })
  }
  return out
}
