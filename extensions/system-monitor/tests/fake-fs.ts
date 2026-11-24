// cspell:words hidpp
import { expect, vi } from 'vitest'
import type { ReadManyEntry } from '@nuxyorg/core'
import type { SamplerFs } from '../utils/sampler.ts'
import {
  BATTERY_ENERGY,
  BATTERY_MOUSE,
  CGROUP_QBT_SCOPE,
  DISKSTATS,
  LOADAVG,
  MEMINFO,
  NET_DEV,
  PROC_STAT_A,
  PSI_CPU,
  PSI_IO,
  PSI_MEMORY,
  STATUS_ZSH,
  VMSTAT,
} from './fixtures.ts'

/** A fake `/proc` + `/sys` with `n` processes (PIDs 100…). */
export function fakeFs(n: number, extra: Record<string, string> = {}) {
  const files: Record<string, string> = {
    '/proc/stat': PROC_STAT_A,
    '/proc/meminfo': MEMINFO,
    '/proc/vmstat': VMSTAT,
    '/proc/diskstats': DISKSTATS,
    '/proc/net/dev': NET_DEV,
    '/proc/loadavg': LOADAVG,
    '/proc/pressure/cpu': PSI_CPU,
    '/proc/pressure/memory': PSI_MEMORY,
    '/proc/pressure/io': PSI_IO,
    '/sys/class/hwmon/hwmon0/name': 'k10temp\n',
    '/sys/class/hwmon/hwmon0/temp1_label': 'Tctl\n',
    '/sys/class/hwmon/hwmon0/temp1_input': '50250\n',
    '/sys/class/drm/card0/device/vendor': '0x1002\n',
    '/sys/class/drm/card0/device/uevent': 'DRIVER=amdgpu\n',
    '/sys/class/drm/card0/device/gpu_busy_percent': '7\n',
    '/sys/class/drm/card0/device/mem_info_vram_used': '1024\n',
    '/sys/class/drm/card0/device/mem_info_vram_total': '4096\n',
    '/sys/class/drm/card1/device/vendor': '0x10de\n',
    '/sys/class/drm/card1/device/uevent': 'DRIVER=nvidia\nPCI_ID=10DE:2782\n',
    '/sys/class/drm/card1/device/power/runtime_status': 'active\n',
    '/sys/class/power_supply/BAT0/uevent': BATTERY_ENERGY,
    '/sys/class/power_supply/hidpp_battery_0/uevent': BATTERY_MOUSE,
    '/sys/devices/system/cpu/cpu0/cpufreq/scaling_cur_freq': '3000000\n',
    '/sys/devices/system/cpu/cpu1/cpufreq/scaling_cur_freq': '1000000\n',
    '/sys/devices/system/cpu/cpu0/cpufreq/cpuinfo_max_freq': '5000000\n',
    ...extra,
  }
  for (let i = 0; i < n; i++) {
    const pid = 100 + i
    files[`/proc/${pid}/stat`] =
      `${pid} (proc${i}) S 1 ${pid} ${pid} 0 -1 0 0 0 0 0 ${i} 0 0 0 20 0 1 0 ${1000 + pid} 1000 256 0`
    files[`/proc/${pid}/io`] = 'read_bytes: 0\nwrite_bytes: 0\n'
    files[`/proc/${pid}/status`] = STATUS_ZSH.replace('8656', '1024')
    files[`/proc/${pid}/cgroup`] = CGROUP_QBT_SCOPE
    files[`/proc/${pid}/cmdline`] = `proc${i}\0--flag\0`
  }
  const dirs: Record<string, string[]> = {
    '/proc': [...Array.from({ length: n }, (_, i) => String(100 + i)), 'self', 'sys'],
    '/sys/class/hwmon': ['hwmon0', 'hwmon1', 'hwmon2'],
    '/sys/class/hwmon/hwmon0': ['name', 'temp1_label', 'temp1_input'],
    '/sys/class/hwmon/hwmon1': ['name', 'temp1_label', 'temp1_input', 'temp2_input'],
    '/sys/class/hwmon/hwmon2': ['name', 'temp1_input'],
    '/sys/class/drm': ['card0', 'card0-DP-1', 'card1', 'renderD128', 'version'],
    '/sys/class/power_supply': ['BAT0', 'hidpp_battery_0', 'AC'],
  }
  const requested: string[][] = []
  const fs: SamplerFs = {
    readMany: vi.fn(async (paths: string[]): Promise<ReadManyEntry[]> => {
      expect(paths.length).toBeLessThanOrEqual(4096)
      requested.push(paths)
      return paths.map((p) =>
        p in files ? { path: p, content: files[p] } : { path: p, content: null, error: 'ENOENT' }
      )
    }),
    readDir: vi.fn(async (dir: string) => {
      const names = dirs[dir]
      if (!names) throw new Error(`ENOENT ${dir}`)
      return names.map((name) => ({ name, isDir: !name.includes('_') }))
    }),
  }
  return { fs, files, requested }
}
