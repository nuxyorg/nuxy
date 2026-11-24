// cspell:words hidpp DIMM
import { describe, it, expect, vi } from 'vitest'
import { discover, Sampler, type SamplerFs } from '../utils/sampler.ts'
import { fakeFs } from './fake-fs.ts'

describe('discover', () => {
  it('finds sensors, AMD and NVIDIA cards, the system battery and cpufreq', async () => {
    const { fs } = fakeFs(0)
    const hw = await discover(fs, [0, 1])
    expect(hw.sensors).toEqual([
      {
        chip: 'k10temp',
        label: 'Tctl',
        crit: null,
        input: '/sys/class/hwmon/hwmon0/temp1_input',
      },
    ])
    expect(hw.amd.map((g) => g.id)).toEqual(['card0'])
    expect(hw.nvidia).toEqual({ runtimeStatus: '/sys/class/drm/card1/device/power/runtime_status' })
    expect(hw.batteries).toEqual([
      '/sys/class/power_supply/BAT0/uevent',
      '/sys/class/power_supply/hidpp_battery_0/uevent',
      '/sys/class/power_supply/AC/uevent',
    ])
    expect(hw.freqPaths).toEqual([
      '/sys/devices/system/cpu/cpu0/cpufreq/scaling_cur_freq',
      '/sys/devices/system/cpu/cpu1/cpufreq/scaling_cur_freq',
    ])
    expect(hw.maxMhz).toBe(5000)
  })

  it('a machine without hwmon, GPU or battery has none', async () => {
    const fs: SamplerFs = {
      readMany: async (paths) => paths.map((p) => ({ path: p, content: null, error: 'ENOENT' })),
      readDir: async () => {
        throw new Error('ENOENT')
      },
    }
    expect(await discover(fs, [0])).toEqual({
      sensors: [],
      amd: [],
      nvidia: null,
      batteries: [],
      freqPaths: ['/sys/devices/system/cpu/cpu0/cpufreq/scaling_cur_freq'],
      maxMhz: null,
    })
  })
})

describe('Sampler', () => {
  it('reads everything in a fixed number of readMany calls, whatever the process count', async () => {
    for (const n of [3, 1500]) {
      const { fs } = fakeFs(n)
      const s = new Sampler(fs, await discover(fs, [0, 1]))
      vi.mocked(fs.readMany).mockClear()
      const raw = await s.sample()
      expect(raw.procs).toHaveLength(n)
      // Counters, then the identity of new processes; chunked at 4096 paths per call.
      expect(vi.mocked(fs.readMany).mock.calls.length).toBeLessThanOrEqual(n > 1000 ? 4 : 2)
    }
  })

  it('reads status, cgroup and cmdline once per process, not every sample', async () => {
    const { fs, requested } = fakeFs(5)
    const s = new Sampler(fs, await discover(fs, [0, 1]))
    requested.length = 0
    await s.sample()
    expect(requested.flat().filter((p) => p.endsWith('/cgroup'))).toHaveLength(5)
    requested.length = 0
    await s.sample()
    expect(requested.flat().filter((p) => /\/(status|cgroup|cmdline)$/.test(p))).toEqual([])
    expect(requested).toHaveLength(1)
  })

  it('parses meters, pressure and processes with their identity', async () => {
    const { fs } = fakeFs(2)
    const s = new Sampler(fs, await discover(fs, [0, 1]))
    const raw = await s.sample()
    expect(raw.mem.totalKb).toBe(65018748)
    expect(raw.pressure.io?.some.avg10).toBe(77.79)
    expect(raw.load).toEqual([2.56, 1.36, 1.23])
    expect(raw.disks.map((d) => d.name)).toEqual(['sda', 'nvme0n1', 'mmcblk0'])
    expect(raw.sensors[0]).toMatchObject({ label: 'Tctl', celsius: 50.25, kind: 'cpu' })
    expect(raw.clocksMhz).toEqual([3000, 1000])
    expect(raw.amdGpus[0]).toMatchObject({ id: 'card0', busyPct: 7 })
    expect(raw.batteries).toHaveLength(1)
    expect(raw.procs[0]).toMatchObject({
      stat: { pid: 100, comm: 'proc0', startTime: 1100, rssPages: 256 },
      io: { readBytes: 0, writeBytes: 0 },
      identity: { uid: 1000, argv: ['proc0', '--flag'] },
    })
    expect(raw.procs[0].identity.group.key).toBe('app:org.qbittorrent.qBittorrent')
  })

  it('reads slow sensors (NVMe: an admin command to the drive) at most every 5 s', async () => {
    const { fs, requested } = fakeFs(1, {
      '/sys/class/hwmon/hwmon1/name': 'nvme\n',
      '/sys/class/hwmon/hwmon1/temp1_label': 'Composite\n',
      '/sys/class/hwmon/hwmon1/temp1_input': '38850\n',
      '/sys/class/hwmon/hwmon1/temp2_input': '38000\n',
      '/sys/class/hwmon/hwmon2/name': 'spd5118\n',
      '/sys/class/hwmon/hwmon2/temp1_input': '30000\n',
    })
    let now = 0
    const s = new Sampler(fs, await discover(fs, [0]), () => now)
    // Only the drive's composite sensor; DIMM and Wi-Fi sensors are not shown.
    expect(s.sensorInputs()).toEqual([
      '/sys/class/hwmon/hwmon0/temp1_input',
      '/sys/class/hwmon/hwmon1/temp1_input',
    ])
    const nvmeReads = () =>
      requested.flat().filter((p) => p === '/sys/class/hwmon/hwmon1/temp1_input').length
    const a = await s.sample()
    expect(a.sensors.map((x) => x.label)).toEqual(['Tctl', 'Composite'])
    now = 1000
    const b = await s.sample()
    expect(nvmeReads()).toBe(1)
    expect(b.sensors.map((x) => x.label)).toEqual(['Tctl', 'Composite'])
    now = 6000
    await s.sample()
    expect(nvmeReads()).toBe(2)
  })

  it('derives the page size from VmRSS and the RSS pages of the same process', async () => {
    const { fs } = fakeFs(1)
    const s = new Sampler(fs, await discover(fs, [0]))
    await s.sample()
    // 1024 kB in status, 256 pages in stat.
    expect(s.pageSize).toBe(4096)
  })

  it('a process that exited between listing and reading is skipped', async () => {
    const { fs, files } = fakeFs(3)
    delete files['/proc/101/stat']
    const s = new Sampler(fs, await discover(fs, [0]))
    const raw = await s.sample()
    expect(raw.procs.map((p) => p.stat.pid)).toEqual([100, 102])
  })

  it('forgets the identity of exited processes and re-reads a recycled PID', async () => {
    const { fs, files, requested } = fakeFs(1)
    const s = new Sampler(fs, await discover(fs, [0]))
    await s.sample()
    files['/proc/100/stat'] = files['/proc/100/stat'].replace(' 1100 ', ' 9999 ')
    requested.length = 0
    await s.sample()
    expect(requested.flat()).toContain('/proc/100/cgroup')
  })
})
