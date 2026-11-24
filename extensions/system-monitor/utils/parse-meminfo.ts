import type { MemInfo, VmStat } from '../types.ts'

function fieldsOf(text: string): Map<string, number> {
  const out = new Map<string, number>()
  for (const line of text.split('\n')) {
    const m = /^([\w()]+):?\s+(\d+)/.exec(line)
    if (m) out.set(m[1], Number(m[2]))
  }
  return out
}

/** `/proc/meminfo` (values in kB). Used memory is `MemTotal − MemAvailable`. */
export function parseMeminfo(text: string): MemInfo {
  const f = fieldsOf(text)
  const get = (k: string) => f.get(k) ?? 0
  const available = f.has('MemAvailable')
    ? get('MemAvailable')
    : get('MemFree') + get('Buffers') + get('Cached')
  return {
    totalKb: get('MemTotal'),
    availableKb: available,
    swapTotalKb: get('SwapTotal'),
    swapFreeKb: get('SwapFree'),
  }
}

/** `/proc/vmstat` → pages swapped in and out since boot. */
export function parseVmstat(text: string): VmStat {
  const f = fieldsOf(text)
  return { pswpin: f.get('pswpin') ?? 0, pswpout: f.get('pswpout') ?? 0 }
}
