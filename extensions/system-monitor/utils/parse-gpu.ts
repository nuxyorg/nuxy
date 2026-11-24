// cspell:words noheader nounits
import type { GpuSample } from '../types.ts'

function num(text: string | null | undefined): number | null {
  const t = text?.trim() ?? ''
  if (t === '' || t.startsWith('[')) return null
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}

/** AMD: `gpu_busy_percent`, `mem_info_vram_used`, `mem_info_vram_total` of `cardN/device`. */
export function parseAmdGpu(
  id: string,
  files: { busy: string | null; used: string | null; total: string | null }
): GpuSample {
  return {
    id,
    vendor: 'amd',
    name: 'AMD GPU',
    busyPct: num(files.busy),
    vramUsedBytes: num(files.used),
    vramTotalBytes: num(files.total),
    celsius: null,
  }
}

/** The `nvidia-smi` query: name, utilization, used and total memory (MiB), temperature. */
export const NVIDIA_SMI_ARGS = [
  '--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu',
  '--format=csv,noheader,nounits',
]

const MIB = 1024 * 1024

export function parseNvidiaSmi(text: string): GpuSample[] {
  const out: GpuSample[] = []
  for (const line of text.split('\n')) {
    const f = line.split(',').map((s) => s.trim())
    if (f.length < 5 || !f[0]) continue
    const used = num(f[2])
    const total = num(f[3])
    out.push({
      id: `nvidia${out.length}`,
      vendor: 'nvidia',
      name: f[0],
      busyPct: num(f[1]),
      vramUsedBytes: used === null ? null : used * MIB,
      vramTotalBytes: total === null ? null : total * MIB,
      celsius: num(f[4]),
    })
  }
  return out
}
