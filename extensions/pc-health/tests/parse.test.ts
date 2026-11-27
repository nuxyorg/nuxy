// cspell:words acpitz DNNJ QJXD EFRX
import { describe, it, expect } from 'vitest'
import { parseTempSensor, parseFanSensor, thermalStatus, fanStatus } from '../utils/parse-hwmon.ts'
import { parseBatteryUevent, batteryStatus } from '../utils/parse-battery.ts'
import { parseNvmeSysfs, nvmeDriveStatus } from '../utils/parse-nvme.ts'
import {
  driveStatus,
  parseSmartScan,
  parseSmartctlJson,
  smartctlPermissionDenied,
} from '../utils/parse-smartctl.ts'
import nvmeFixture from './fixtures/smart-nvme.json'
import sataFixture from './fixtures/smart-sata.json'
import scanFixture from './fixtures/smart-scan.json'
import { parseMdstat, raidStatus } from '../utils/parse-mdstat.ts'
import { edacStatus } from '../utils/parse-edac.ts'
import { parseHardwareErrors, hardwareErrorStatus } from '../utils/parse-journal.ts'
import { parseBiosDate, countFwupdUpgrades, firmwareStatus } from '../utils/parse-firmware.ts'
import { parseDf, capacityStatus } from '../utils/parse-df.ts'

describe('parse-hwmon', () => {
  it('parses millidegree temps and fans', () => {
    const t = parseTempSensor('k10temp', 'Tctl', '75000', '95000')
    expect(t).toMatchObject({ celsius: 75, critCelsius: 95, kind: 'cpu' })
    expect(parseFanSensor('nct6798', 'CPU', '1200', '1')).toEqual({
      chip: 'nct6798',
      label: 'CPU',
      rpm: 1200,
    })
    expect(parseFanSensor('nct6799', null, '587', '2')?.label).toBe('Fan 2')
  })

  it('reads the high threshold (tempN_max) next to crit', () => {
    expect(parseTempSensor('nvme', 'Composite', '41850', '84850', '81850')).toMatchObject({
      celsius: 41.85,
      critCelsius: 84.85,
      maxCelsius: 81.85,
    })
    expect(parseTempSensor('acpitz', null, '30000', null)).toMatchObject({ maxCelsius: null })
  })

  it('drops placeholder limits: NVMe reports 0xFFFF K (65261.85 °C) for "no threshold"', () => {
    const s = parseTempSensor('nvme', 'Sensor 1', '48850', null, '65261850')
    expect(s).toMatchObject({ celsius: 48.85, maxCelsius: null, critCelsius: null })
    expect(parseTempSensor('nvme', 'Sensor 1', '48850', '65261850', null)).toMatchObject({
      critCelsius: null,
    })
  })

  it('flags near-crit and stopped fans while hot', () => {
    const hot = parseTempSensor('k10temp', 'Tctl', '92000', '95000')!
    expect(thermalStatus([hot]).status).toBe('warn')
    const over = parseTempSensor('k10temp', 'Tctl', '96000', '95000')!
    expect(thermalStatus([over]).status).toBe('fail')
    expect(fanStatus([{ chip: 'nct', label: 'cpu', rpm: 0 }], [hot]).status).toBe('fail')
    const cool = parseTempSensor('k10temp', 'Tctl', '45000', '95000')!
    expect(fanStatus([{ chip: 'nct', label: 'cpu', rpm: 0 }], [cool]).status).toBe('pass')
  })
})

describe('parse-battery', () => {
  it('computes health from design capacity', () => {
    const uevent = [
      'POWER_SUPPLY_NAME=BAT0',
      'POWER_SUPPLY_TYPE=Battery',
      'POWER_SUPPLY_ENERGY_FULL=40000000',
      'POWER_SUPPLY_ENERGY_FULL_DESIGN=50000000',
      'POWER_SUPPLY_CYCLE_COUNT=320',
    ].join('\n')
    const b = parseBatteryUevent('BAT0', uevent)!
    expect(b.healthPct).toBe(80)
    expect(b.cycles).toBe(320)
    expect(batteryStatus([b]).status).toBe('warn')
  })
})

describe('parse-nvme', () => {
  it('fails on critical_warning and warns on high wear', () => {
    const ok = parseNvmeSysfs('nvme0', {
      critical_warning: '0',
      available_spare: '100',
      available_spare_threshold: '10',
      percentage_used: '12',
    })!
    expect(nvmeDriveStatus([ok]).status).toBe('pass')
    const bad = parseNvmeSysfs('nvme0', {
      critical_warning: '1',
      percentage_used: '10',
    })!
    expect(nvmeDriveStatus([bad]).status).toBe('fail')
    const worn = parseNvmeSysfs('nvme0', {
      critical_warning: '0',
      percentage_used: '85',
    })!
    expect(nvmeDriveStatus([worn]).status).toBe('warn')
  })
})

describe('parse-smartctl', () => {
  it('parses JSON health and detects permission errors', () => {
    const json = JSON.stringify({
      device: { name: '/dev/nvme0' },
      model_name: 'SSD',
      serial_number: 'X',
      smart_status: { passed: true },
      nvme_smart_health_information_log: { percentage_used: 5 },
    })
    expect(parseSmartctlJson(json)).toMatchObject({
      device: '/dev/nvme0',
      passed: true,
      wearPct: 5,
    })
    expect(smartctlPermissionDenied('Permission denied', 2)).toBe(true)
  })
})

describe('parse-mdstat', () => {
  it('detects degraded arrays', () => {
    const text = `Personalities : [raid1]
md0 : active raid1 sda1[0] sdb1[1]
      1000 blocks [2/1] [U_]
`
    const arrays = parseMdstat(text)
    expect(arrays[0]).toMatchObject({ name: 'md0', degraded: true })
    expect(raidStatus(arrays).status).toBe('fail')
    expect(raidStatus([]).status).toBe('skip')
  })
})

describe('parse-edac', () => {
  it('fails on uncorrected errors', () => {
    expect(edacStatus([{ name: 'mc0', ce: 2, ue: 0 }]).status).toBe('warn')
    expect(edacStatus([{ name: 'mc0', ce: 0, ue: 1 }]).status).toBe('fail')
    expect(edacStatus([]).status).toBe('skip')
  })
})

describe('parse-journal', () => {
  it('tags hardware error lines', () => {
    const hits = parseHardwareErrors(
      'kernel: mce: [Hardware Error]: Processor\nkernel: nvme 0000:01:00.0: timeout\n'
    )
    expect(hits.map((h) => h.tag).sort()).toEqual(['mce', 'nvme'])
    expect(hardwareErrorStatus(hits).status).toBe('fail')
  })
})

describe('parse-firmware', () => {
  it('ages BIOS dates and counts fwupd upgrades', () => {
    const now = new Date('2026-11-24T00:00:00Z')
    expect(parseBiosDate('01/15/2018', now)).toBeGreaterThan(8)
    expect(countFwupdUpgrades('No upgrades available')).toBe(0)
    expect(countFwupdUpgrades('Device: Foo\n  Upgrade: 1.2 → 1.3')).toBe(1)
    expect(
      firmwareStatus({
        biosVendor: 'AMI',
        biosVersion: '1',
        biosDate: '01/15/2018',
        ageYears: 8,
        pendingUpdates: 0,
      }).status
    ).toBe('warn')
  })
})

describe('parse-df', () => {
  it('picks root and home and warns when full', () => {
    const posix = `Filesystem 1B-blocks Used Available Capacity Mounted on
/dev/sda1 100000000 95000000 5000000 95% /
/dev/sda2 200000000 100000000 100000000 50% /home
`
    const mounts = parseDf(posix, { home: '/home/user' })
    expect(mounts.map((m) => m.target).sort()).toEqual(['/', '/home'])
    expect(capacityStatus(mounts, 90).status).toBe('warn')
  })
})

describe('parse-smartctl: CrystalDiskInfo-style drive report', () => {
  it('reads an NVMe drive: wear, spare, writes, hours, temperature', () => {
    expect(parseSmartctlJson(JSON.stringify(nvmeFixture))).toMatchObject({
      device: '/dev/nvme0',
      protocol: 'NVMe',
      model: 'Samsung SSD 990 PRO 2TB',
      serial: 'S7DNNJ0W123456X',
      firmware: '4B2QJXD7',
      capacityBytes: 2000398934016,
      ssd: true,
      passed: true,
      wearPct: 3,
      spare: 100,
      spareThreshold: 10,
      criticalWarning: 0,
      mediaErrors: 0,
      unsafeShutdowns: 37,
      temperatureC: 41,
      powerOnHours: 6123,
      powerCycles: 812,
      // NVMe data units are 1000 × 512 bytes.
      writtenBytes: 45678901 * 512000,
    })
  })

  it('reads a SATA hard disk: sector counters, hours, temperature', () => {
    expect(parseSmartctlJson(JSON.stringify(sataFixture))).toMatchObject({
      device: '/dev/sdb',
      protocol: 'ATA',
      model: 'WDC WD40EFRX-68N32N0',
      ssd: false,
      passed: true,
      wearPct: null,
      reallocated: 8,
      pending: 2,
      uncorrectable: 0,
      temperatureC: 36,
      powerOnHours: 35210,
      powerCycles: 403,
    })
  })

  it('a reply with no drive data (no permission) is not a report', () => {
    const denied = JSON.stringify({
      smartctl: { exit_status: 2, messages: [{ string: 'Permission denied', severity: 'error' }] },
      device: { name: '/dev/nvme0' },
    })
    expect(parseSmartctlJson(denied)).toBeNull()
  })

  it('lists the drives from smartctl --scan', () => {
    expect(parseSmartScan(JSON.stringify(scanFixture))).toEqual([
      { device: '/dev/sdb', label: '/dev/sdb [SAT]' },
      { device: '/dev/nvme0', label: '/dev/nvme0' },
    ])
    expect(parseSmartScan('nope')).toEqual([])
  })

  it('judges a drive like CrystalDiskInfo: Good / Caution / Bad', () => {
    const nvme = parseSmartctlJson(JSON.stringify(nvmeFixture))!
    const sata = parseSmartctlJson(JSON.stringify(sataFixture))!
    expect(driveStatus(nvme)).toBe('pass')
    // Reallocated or pending sectors: caution.
    expect(driveStatus(sata)).toBe('warn')
    expect(driveStatus({ ...nvme, mediaErrors: 1 })).toBe('warn')
    expect(driveStatus({ ...nvme, wearPct: 85 })).toBe('warn')
    // SMART failed, worn out, NVMe critical warning or spare under threshold: bad.
    expect(driveStatus({ ...nvme, passed: false })).toBe('fail')
    expect(driveStatus({ ...nvme, wearPct: 97 })).toBe('fail')
    expect(driveStatus({ ...nvme, criticalWarning: 4 })).toBe('fail')
    expect(driveStatus({ ...nvme, spare: 5 })).toBe('fail')
  })
})
