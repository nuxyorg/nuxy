import { describe, it, expect } from 'vitest'
import { parseTempSensor, parseFanSensor, thermalStatus, fanStatus } from '../utils/parse-hwmon.ts'
import { parseBatteryUevent, batteryStatus } from '../utils/parse-battery.ts'
import { parseNvmeSysfs, nvmeDriveStatus } from '../utils/parse-nvme.ts'
import { parseSmartctlJson, smartctlPermissionDenied } from '../utils/parse-smartctl.ts'
import { parseMdstat, raidStatus } from '../utils/parse-mdstat.ts'
import { edacStatus } from '../utils/parse-edac.ts'
import { parseHardwareErrors, hardwareErrorStatus } from '../utils/parse-journal.ts'
import { parseBiosDate, countFwupdUpgrades, firmwareStatus } from '../utils/parse-firmware.ts'
import { parseDf, capacityStatus } from '../utils/parse-df.ts'

describe('parse-hwmon', () => {
  it('parses millidegree temps and fans', () => {
    const t = parseTempSensor('k10temp', 'Tctl', '75000', '95000')
    expect(t).toMatchObject({ celsius: 75, critCelsius: 95, kind: 'cpu' })
    expect(parseFanSensor('nct6798', 'fan1', '1200')).toEqual({
      chip: 'nct6798',
      label: 'fan1',
      rpm: 1200,
    })
  })

  it('flags near-crit and stopped fans while hot', () => {
    const hot = parseTempSensor('k10temp', 'Tctl', '92000', '95000')!
    expect(thermalStatus([hot]).status).toBe('warn')
    const over = parseTempSensor('k10temp', 'Tctl', '96000', '95000')!
    expect(thermalStatus([over]).status).toBe('fail')
    expect(fanStatus([{ chip: 'nct', label: 'cpu', rpm: 0 }], [hot]).status).toBe('fail')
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
