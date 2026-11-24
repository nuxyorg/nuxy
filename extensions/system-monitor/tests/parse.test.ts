// cspell:words sdab xvdb Tccd AUXTIN SYSTIN
import { describe, it, expect } from 'vitest'
import { parseCpuStat, parseLoadavg } from '../utils/parse-stat.ts'
import { parseMeminfo, parseVmstat } from '../utils/parse-meminfo.ts'
import { parseDiskstats, isWholeDisk } from '../utils/parse-diskstats.ts'
import { parseNetDev, isRealInterface } from '../utils/parse-net-dev.ts'
import { parsePsi } from '../utils/parse-psi.ts'
import { parseCmdline, parseIo, parseProcStat, parseStatus } from '../utils/parse-proc.ts'
import { cpuPackage, keySensors, parseSensor, sensorKind } from '../utils/parse-hwmon.ts'
import { parseAmdGpu, parseNvidiaSmi } from '../utils/parse-gpu.ts'
import { parseBattery } from '../utils/parse-battery.ts'
import {
  BATTERY_CHARGE,
  BATTERY_ENERGY,
  BATTERY_MOUSE,
  DISKSTATS,
  HWMON,
  IO_ZSH,
  LOADAVG,
  MEMINFO,
  NET_DEV,
  NVIDIA_SMI,
  NVIDIA_SMI_TWO,
  PROC_STAT_A,
  PSI_CPU,
  PSI_CPU_OLD,
  PSI_IO,
  STAT_KTHREADD,
  STAT_ODD_COMM,
  STAT_SD_PAM,
  STAT_SYSTEMD,
  STATUS_ZSH,
  VMSTAT,
} from './fixtures.ts'

describe('/proc/stat', () => {
  it('reads busy and total jiffies for all CPUs and per core', () => {
    const s = parseCpuStat(PROC_STAT_A)
    // idle + iowait are not busy; guest time is already in user / nice.
    expect(s.all.total).toBe(1624758 + 1535354 + 745465 + 126546666 + 11140249 + 196800 + 78178)
    expect(s.all.busy).toBe(1624758 + 1535354 + 745465 + 196800 + 78178)
    expect([...s.cores.keys()]).toEqual([0, 1])
    expect(s.cores.get(0)).toEqual({
      busy: 14708 + 32698 + 10818 + 3033 + 22785,
      total: 14708 + 32698 + 10818 + 4230674 + 147133 + 3033 + 22785,
    })
  })

  it('keeps the index of each online CPU', () => {
    const s = parseCpuStat('cpu  1 0 0 9 0 0 0 0\ncpu0 1 0 0 4 0 0 0 0\ncpu2 0 0 0 5 0 0 0 0\n')
    expect([...s.cores.keys()]).toEqual([0, 2])
  })

  it('reads the load average', () => {
    expect(parseLoadavg(LOADAVG)).toEqual([2.56, 1.36, 1.23])
    expect(parseLoadavg('')).toBeNull()
  })
})

describe('/proc/meminfo and /proc/vmstat', () => {
  it('reads total, available and swap', () => {
    expect(parseMeminfo(MEMINFO)).toEqual({
      totalKb: 65018748,
      availableKb: 51708036,
      swapTotalKb: 65017852,
      swapFreeKb: 62384280,
    })
  })

  it('falls back to free + buffers + cached without MemAvailable (very old kernels)', () => {
    const m = parseMeminfo('MemTotal: 100 kB\nMemFree: 10 kB\nBuffers: 5 kB\nCached: 20 kB\n')
    expect(m.availableKb).toBe(35)
  })

  it('reads swap-in and swap-out pages', () => {
    expect(parseVmstat(VMSTAT)).toEqual({ pswpin: 231668, pswpout: 1195831 })
  })
})

describe('/proc/diskstats', () => {
  it('keeps whole disks only', () => {
    const disks = parseDiskstats(DISKSTATS)
    expect(disks.map((d) => d.name)).toEqual(['sda', 'nvme0n1', 'mmcblk0'])
    expect(disks[0]).toEqual({
      name: 'sda',
      readSectors: 72696128,
      writeSectors: 36639896,
      ioMs: 159986,
    })
  })

  it('tells whole disks from partitions and virtual devices', () => {
    for (const n of ['sda', 'sdab', 'vda', 'xvdb', 'nvme0n1', 'nvme12n3', 'mmcblk0', 'hda']) {
      expect(isWholeDisk(n), n).toBe(true)
    }
    for (const n of ['sda1', 'nvme0n1p7', 'mmcblk0p1', 'loop0', 'zram0', 'dm-0', 'md0', 'sr0']) {
      expect(isWholeDisk(n), n).toBe(false)
    }
  })
})

describe('/proc/net/dev', () => {
  it('keeps real interfaces only', () => {
    const nets = parseNetDev(NET_DEV)
    expect(nets.map((n) => n.name)).toEqual(['eno1', 'wlan0', 'wg0'])
    expect(nets[0]).toEqual({ name: 'eno1', rxBytes: 67706207619, txBytes: 3113645662 })
  })

  it('hides loopback, bridges and container links', () => {
    for (const n of ['lo', 'veth3b9a0e8', 'br-521f', 'docker0', 'virbr0', 'vnet3', 'podman0']) {
      expect(isRealInterface(n), n).toBe(false)
    }
    for (const n of ['eth0', 'enp5s0', 'wlp3s0', 'wg0', 'tun0']) {
      expect(isRealInterface(n), n).toBe(true)
    }
  })
})

describe('/proc/pressure', () => {
  it('reads some and full', () => {
    expect(parsePsi(PSI_IO)).toEqual({
      some: { avg10: 77.79, avg60: 75.81, avg300: 76.52, total: 31667763527 },
      full: { avg10: 76.71, avg60: 74.1, avg300: 74.87, total: 30557377381 },
    })
    expect(parsePsi(PSI_CPU)?.some.avg10).toBe(0.01)
  })

  it('accepts a CPU file without a full line', () => {
    expect(parsePsi(PSI_CPU_OLD)).toEqual({
      some: { avg10: 12.5, avg60: 3, avg300: 1, total: 1000 },
      full: null,
    })
  })

  it('is null for a missing or garbled file', () => {
    expect(parsePsi(null)).toBeNull()
    expect(parsePsi('')).toBeNull()
    expect(parsePsi('nonsense')).toBeNull()
  })
})

describe('/proc/<pid>/stat', () => {
  it('reads the fields after comm', () => {
    expect(parseProcStat(STAT_SYSTEMD)).toEqual({
      pid: 1,
      comm: 'systemd',
      state: 'S',
      ppid: 0,
      pgid: 1,
      sid: 1,
      cpuTicks: 359 + 261,
      startTime: 17,
      rssPages: 3888,
      threads: 1,
    })
    expect(parseProcStat(STAT_KTHREADD)).toMatchObject({ pid: 2, ppid: 0, comm: 'kthreadd' })
  })

  it('handles a comm with parentheses and spaces', () => {
    expect(parseProcStat(STAT_SD_PAM)).toMatchObject({ pid: 1148, comm: '(sd-pam)', ppid: 1131 })
    expect(parseProcStat(STAT_ODD_COMM)).toMatchObject({
      pid: 4242,
      comm: 'tmux: se) rv',
      state: 'R',
      cpuTicks: 200,
      threads: 3,
      startTime: 5000,
      rssPages: 2048,
    })
  })

  it('is null for a garbled line', () => {
    expect(parseProcStat('')).toBeNull()
    expect(parseProcStat('12 (x')).toBeNull()
  })
})

describe('/proc/<pid>/status, io, cmdline', () => {
  it('reads the real UID and VmRSS', () => {
    expect(parseStatus(STATUS_ZSH)).toEqual({ name: 'zsh', uid: 1000, vmRssKb: 8656 })
    expect(parseStatus('Name:\tkthreadd\nUid:\t0\t0\t0\t0\n')).toEqual({
      name: 'kthreadd',
      uid: 0,
      vmRssKb: null,
    })
  })

  it('reads storage bytes from io', () => {
    expect(parseIo(IO_ZSH)).toEqual({ readBytes: 4096, writeBytes: 8192 })
    expect(parseIo(null)).toBeNull()
  })

  it('splits a NUL-separated command line; a kernel thread has none', () => {
    expect(parseCmdline('/usr/bin/zsh\0-c\0echo hi\0')).toEqual(['/usr/bin/zsh', '-c', 'echo hi'])
    expect(parseCmdline('')).toEqual([])
  })
})

describe('hwmon sensors', () => {
  it('classifies chips', () => {
    expect(sensorKind('k10temp')).toBe('cpu')
    expect(sensorKind('coretemp')).toBe('cpu')
    expect(sensorKind('zenpower')).toBe('cpu')
    expect(sensorKind('amdgpu')).toBe('gpu')
    expect(sensorKind('nouveau')).toBe('gpu')
    expect(sensorKind('nvme')).toBe('nvme')
    expect(sensorKind('nct6799')).toBe('board')
    expect(sensorKind('it8689')).toBe('board')
    expect(sensorKind('mt7921_phy0')).toBe('other')
  })

  it('reads millidegrees, the label and the critical value', () => {
    const t = HWMON.nvme.temps[0]
    expect(parseSensor('nvme', t.label, t.input, t.crit)).toEqual({
      chip: 'nvme',
      label: 'Composite',
      kind: 'nvme',
      celsius: 38.85,
      critCelsius: 84.85,
    })
    expect(parseSensor('mt7921_phy0', null, '41000\n', null)?.label).toBe('mt7921_phy0')
    expect(parseSensor('x', null, 'garbage', null)).toBeNull()
  })

  it('finds the CPU package sensor', () => {
    const amd = HWMON.k10temp.temps.map((t) => parseSensor('k10temp', t.label, t.input, t.crit)!)
    expect(cpuPackage(amd)?.label).toBe('Tctl')
    const intel = HWMON.coretemp.temps.map(
      (t) => parseSensor('coretemp', t.label, t.input, t.crit)!
    )
    expect(cpuPackage(intel)?.label).toBe('Package id 0')
    expect(cpuPackage([])).toBeNull()
  })
})

describe('keySensors', () => {
  it('keeps the CPU package, GPUs, drives and the hottest plausible board sensor', () => {
    const s = (chip: string, label: string, celsius: number) =>
      parseSensor(chip, label, String(celsius * 1000), null)!
    const all = [
      s('k10temp', 'Tccd1', 45),
      s('k10temp', 'Tctl', 50),
      s('amdgpu', 'edge', 46),
      s('nvme', 'Composite', 42),
      s('nct6799', 'AUXTIN1', 4),
      s('nct6799', 'SYSTIN', 42),
      s('nct6799', 'TSI0_TEMP', 48.5),
      s('nct6799', 'PCH_CHIP_TEMP', 0),
    ]
    expect(keySensors(all).map((x) => `${x.chip}/${x.label}`)).toEqual([
      'k10temp/Tctl',
      'amdgpu/edge',
      'nvme/Composite',
      'nct6799/TSI0_TEMP',
    ])
    expect(keySensors([])).toEqual([])
  })
})

describe('GPU', () => {
  it('reads AMD sysfs values', () => {
    expect(
      parseAmdGpu('card0', { busy: '7\n', used: '1073741824\n', total: '2147483648\n' })
    ).toEqual({
      id: 'card0',
      vendor: 'amd',
      name: 'AMD GPU',
      busyPct: 7,
      vramUsedBytes: 1073741824,
      vramTotalBytes: 2147483648,
      celsius: null,
    })
    expect(parseAmdGpu('card0', { busy: null, used: null, total: null }).busyPct).toBeNull()
  })

  it('reads nvidia-smi CSV, also a decimal temperature and [N/A] fields', () => {
    expect(parseNvidiaSmi(NVIDIA_SMI)).toEqual([
      {
        id: 'nvidia0',
        vendor: 'nvidia',
        name: 'NVIDIA GeForce RTX 4070 Ti',
        busyPct: 9,
        vramUsedBytes: 953 * 1024 * 1024,
        vramTotalBytes: 12282 * 1024 * 1024,
        celsius: 42.33,
      },
    ])
    const two = parseNvidiaSmi(NVIDIA_SMI_TWO)
    expect(two).toHaveLength(2)
    expect(two[1]).toMatchObject({ id: 'nvidia1', name: 'Tesla T4', busyPct: null, celsius: null })
    expect(parseNvidiaSmi('')).toEqual([])
  })
})

describe('battery', () => {
  it('reads energy and power: percent, watts and time to empty', () => {
    expect(parseBattery(BATTERY_ENERGY)).toEqual({
      name: 'BAT0',
      percent: 51,
      status: 'Discharging',
      watts: 8.5,
      minutesToEmpty: 180,
      minutesToFull: null,
    })
  })

  it('reads charge and current: watts from current × voltage, time to full', () => {
    expect(parseBattery(BATTERY_CHARGE)).toEqual({
      name: 'BAT1',
      percent: 75,
      status: 'Charging',
      watts: 24,
      minutesToEmpty: null,
      minutesToFull: 30,
    })
  })

  it('a mouse battery (scope Device) is not the system battery', () => {
    expect(parseBattery(BATTERY_MOUSE)).toBeNull()
    expect(parseBattery('POWER_SUPPLY_NAME=AC\nPOWER_SUPPLY_TYPE=Mains\n')).toBeNull()
  })
})
