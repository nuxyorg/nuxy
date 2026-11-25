import type {
  CheckId,
  CheckReason,
  CheckResult,
  CheckStatus,
  HealthSettings,
  Stage,
} from '../types.ts'
import { STAGE_OF } from '../types.ts'
import type { Exec } from './exec.ts'
import type { HealthFs } from './fs-scan.ts'
import { readManyMap, safeReadDir } from './fs-scan.ts'
import { parseBatteryUevent, batteryStatus } from './parse-battery.ts'
import { parseDf, capacityStatus } from './parse-df.ts'
import { parseEdacCount, edacStatus } from './parse-edac.ts'
import { parseBiosDate, countFwupdUpgrades, firmwareStatus } from './parse-firmware.ts'
import {
  parseTempSensor,
  parseFanSensor,
  thermalStatus,
  fanStatus,
  type FanSensor,
  type TempSensor,
} from './parse-hwmon.ts'
import { parseHardwareErrors, hardwareErrorStatus } from './parse-journal.ts'
import { parseMdstat, raidStatus } from './parse-mdstat.ts'
import { parseNvmeSysfs, nvmeDriveStatus } from './parse-nvme.ts'
import { parseSmartctlJson, smartctlPermissionDenied } from './parse-smartctl.ts'

export class MissingCommandError extends Error {
  constructor(public readonly command: string) {
    super(`Missing command: ${command}`)
    this.name = 'MissingCommandError'
  }
}

export interface CheckContext {
  fs: HealthFs
  exec: Exec
  signal: AbortSignal
  settings: HealthSettings
  home: string
  /** When true, try `pkexec smartctl` for drives. */
  elevatedSmart?: boolean
  now?: () => number
}

export interface CheckOut {
  status: Exclude<CheckStatus, 'running'>
  details: CheckResult['details']
  reason?: CheckReason
}

export interface CheckDef {
  id: CheckId
  stage: Stage
  run: (ctx: CheckContext) => Promise<CheckOut>
}

const HWMON = '/sys/class/hwmon'
const POWER = '/sys/class/power_supply'
const NVME = '/sys/class/nvme'
const EDAC = '/sys/devices/system/edac/mc'
const DMI = '/sys/class/dmi/id'
const MDSTAT = '/proc/mdstat'
const BLOCK = '/sys/block'

async function collectHwmon(fs: HealthFs): Promise<{ temps: TempSensor[]; fans: FanSensor[] }> {
  const chips = await safeReadDir(fs, HWMON)
  const temps: TempSensor[] = []
  const fans: FanSensor[] = []

  for (const chip of chips.filter((c) => c.isDir || c.name.startsWith('hwmon'))) {
    const base = `${HWMON}/${chip.name}`
    const entries = await safeReadDir(fs, base)
    const names = entries.map((e) => e.name)
    const paths = [
      `${base}/name`,
      ...names.filter((n) => /^(temp|fan)\d+_/.test(n)).map((n) => `${base}/${n}`),
    ]
    const map = await readManyMap(fs, paths)
    const chipName = (map.get(`${base}/name`) ?? chip.name).trim() || chip.name

    const tempIdx = new Set<string>()
    const fanIdx = new Set<string>()
    for (const n of names) {
      const tm = n.match(/^temp(\d+)_input$/)
      if (tm) tempIdx.add(tm[1]!)
      const fm = n.match(/^fan(\d+)_input$/)
      if (fm) fanIdx.add(fm[1]!)
    }
    for (const i of tempIdx) {
      const s = parseTempSensor(
        chipName,
        map.get(`${base}/temp${i}_label`) ?? null,
        map.get(`${base}/temp${i}_input`) ?? '',
        map.get(`${base}/temp${i}_crit`) ?? null
      )
      if (s) temps.push(s)
    }
    for (const i of fanIdx) {
      const s = parseFanSensor(
        chipName,
        map.get(`${base}/fan${i}_label`) ?? null,
        map.get(`${base}/fan${i}_input`) ?? ''
      )
      if (s) fans.push(s)
    }
  }
  return { temps, fans }
}

async function checkThermals(ctx: CheckContext): Promise<CheckOut> {
  const { temps } = await collectHwmon(ctx.fs)
  const st = thermalStatus(temps)
  return {
    status: st.status,
    details: {
      count: temps.length,
      nearCrit: st.nearCrit,
      hottestC: st.hottest?.celsius ?? null,
      hottest: st.hottest?.label ?? null,
      critC: st.hottest?.critCelsius ?? null,
    },
  }
}

async function checkFans(ctx: CheckContext): Promise<CheckOut> {
  const { temps, fans } = await collectHwmon(ctx.fs)
  const st = fanStatus(fans, temps)
  if (st.status === 'skip') {
    return { status: 'skipped', reason: 'noHardware', details: { count: 0 } }
  }
  return {
    status: st.status,
    details: { count: fans.length, stopped: st.stopped, maxRpm: st.maxRpm },
  }
}

async function checkBattery(ctx: CheckContext): Promise<CheckOut> {
  const entries = await safeReadDir(ctx.fs, POWER)
  const bats = []
  for (const e of entries) {
    const base = `${POWER}/${e.name}`
    const map = await readManyMap(ctx.fs, [`${base}/uevent`, `${base}/type`])
    const type = map.get(`${base}/type`)?.trim().toLowerCase()
    const uevent = map.get(`${base}/uevent`)
    if (type && type !== 'battery') continue
    if (!uevent) continue
    const b = parseBatteryUevent(e.name, uevent)
    if (b) bats.push(b)
  }
  const st = batteryStatus(bats)
  if (st.status === 'skip') {
    return { status: 'skipped', reason: 'noHardware', details: { count: 0 } }
  }
  return {
    status: st.status,
    details: {
      count: bats.length,
      worstPct: st.worstPct,
      cycles: bats[0]?.cycles ?? null,
    },
  }
}

async function checkDrives(ctx: CheckContext): Promise<CheckOut> {
  const nodes = await safeReadDir(ctx.fs, NVME)
  const drives = []
  for (const n of nodes.filter((x) => x.name.startsWith('nvme'))) {
    const base = `${NVME}/${n.name}`
    // Some kernels expose attrs directly; others under `…/device` or hwmon only.
    const paths = [
      'critical_warning',
      'available_spare',
      'available_spare_threshold',
      'percentage_used',
    ].flatMap((a) => [`${base}/${a}`, `${base}/device/${a}`])
    const map = await readManyMap(ctx.fs, paths)
    const pick = (a: string) => map.get(`${base}/${a}`) ?? map.get(`${base}/device/${a}`)
    const d = parseNvmeSysfs(n.name, {
      critical_warning: pick('critical_warning'),
      available_spare: pick('available_spare'),
      available_spare_threshold: pick('available_spare_threshold'),
      percentage_used: pick('percentage_used'),
    })
    if (d) drives.push(d)
  }

  if (drives.length > 0) {
    const st = nvmeDriveStatus(drives)
    return {
      status: st.status === 'skip' ? 'pass' : st.status,
      details: {
        count: drives.length,
        source: 'sysfs',
        worstUsed: st.worstUsed,
        warnings: st.warnings,
      },
    }
  }

  // Fall back to smartctl on /dev/nvme0n1 and /dev/sda when sysfs has nothing.
  const devices = ['/dev/nvme0', '/dev/nvme0n1', '/dev/sda']
  const cmd = ctx.elevatedSmart ? 'pkexec' : 'smartctl'
  const argsFor = (dev: string) =>
    ctx.elevatedSmart ? ['smartctl', '-j', '-H', '-A', dev] : ['-j', '-H', '-A', dev]

  let missing = false
  let needsPrivileges = false
  let any: ReturnType<typeof parseSmartctlJson> = null
  for (const dev of devices) {
    if (ctx.signal.aborted) break
    const res = await ctx.exec(cmd, argsFor(dev), { timeoutMs: 8_000 })
    if (res.missing) {
      missing = true
      break
    }
    if (smartctlPermissionDenied(res.output, res.code)) {
      needsPrivileges = true
      continue
    }
    const parsed = parseSmartctlJson(res.output, dev)
    if (parsed) {
      any = parsed
      break
    }
  }

  if (missing && !any) {
    return {
      status: 'skipped',
      reason: 'missing',
      details: { missing: 'smartctl' },
    }
  }
  if (needsPrivileges && !any) {
    return {
      status: 'skipped',
      reason: 'needsPrivileges',
      details: { missing: ctx.elevatedSmart ? 'pkexec' : null },
    }
  }
  if (!any) {
    return { status: 'skipped', reason: 'noHardware', details: { count: 0 } }
  }

  let status: CheckOut['status'] = 'pass'
  if (any.passed === false) status = 'fail'
  else if (any.wearPct !== null && any.wearPct >= 95) status = 'fail'
  else if (any.wearPct !== null && any.wearPct >= 80) status = 'warn'
  else if (any.reallocated !== null && any.reallocated > 0) status = 'warn'

  return {
    status,
    details: {
      count: 1,
      source: 'smartctl',
      device: any.device,
      passed: any.passed,
      worstUsed: any.wearPct,
      reallocated: any.reallocated,
      warnings: status === 'pass' ? 0 : 1,
    },
  }
}

async function checkCapacity(ctx: CheckContext): Promise<CheckOut> {
  const res = await ctx.exec('df', ['-B1', '-P'], { timeoutMs: 5_000 })
  if (res.missing) {
    return { status: 'skipped', reason: 'missing', details: { missing: 'df' } }
  }
  const mounts = parseDf(res.output, { home: ctx.home })
  const st = capacityStatus(mounts, ctx.settings.capacityWarnPct)
  return {
    status: st.status,
    details: {
      worstPct: st.worstPct,
      worstTarget: st.worstTarget,
      count: mounts.length,
    },
  }
}

async function checkRaid(ctx: CheckContext): Promise<CheckOut> {
  const map = await readManyMap(ctx.fs, [MDSTAT])
  const text = map.get(MDSTAT)
  const arrays = text ? parseMdstat(text) : []
  const blocks = await safeReadDir(ctx.fs, BLOCK)
  const mdNames = blocks.filter((b) => /^md\d+$/.test(b.name)).map((b) => b.name)
  const degPaths = mdNames.map((n) => `${BLOCK}/${n}/md/degraded`)
  const degMap = await readManyMap(ctx.fs, degPaths)
  const sysfsDegraded = mdNames.filter((n) => {
    const v = degMap.get(`${BLOCK}/${n}/md/degraded`)?.trim()
    return v === '1'
  })
  const st = raidStatus(arrays, sysfsDegraded)
  if (st.status === 'skip') {
    return { status: 'skipped', reason: 'noHardware', details: { count: 0 } }
  }
  return {
    status: st.status,
    details: {
      count: Math.max(arrays.length, mdNames.length),
      degraded: st.degraded,
      recovering: st.recovering,
    },
  }
}

async function checkEcc(ctx: CheckContext): Promise<CheckOut> {
  const mcs = await safeReadDir(ctx.fs, EDAC)
  const names = mcs.filter((m) => m.name.startsWith('mc')).map((m) => m.name)
  if (names.length === 0) {
    return { status: 'skipped', reason: 'noHardware', details: { count: 0 } }
  }
  const paths = names.flatMap((n) => [`${EDAC}/${n}/ce_count`, `${EDAC}/${n}/ue_count`])
  const map = await readManyMap(ctx.fs, paths)
  const rows = names.map((n) => ({
    name: n,
    ce: parseEdacCount(map.get(`${EDAC}/${n}/ce_count`)) ?? 0,
    ue: parseEdacCount(map.get(`${EDAC}/${n}/ue_count`)) ?? 0,
  }))
  const st = edacStatus(rows)
  return {
    status: st.status === 'skip' ? 'skipped' : st.status,
    reason: st.status === 'skip' ? 'noHardware' : undefined,
    details: { count: rows.length, ce: st.ce, ue: st.ue },
  }
}

async function checkHardwareErrors(ctx: CheckContext): Promise<CheckOut> {
  const res = await ctx.exec(
    'journalctl',
    ['-k', '-b', '-p', 'err', '-o', 'short-iso', '--no-pager', '-n', '200'],
    { timeoutMs: 8_000 }
  )
  if (res.missing) {
    return { status: 'skipped', reason: 'missing', details: { missing: 'journalctl' } }
  }
  const hits = parseHardwareErrors(res.output)
  const st = hardwareErrorStatus(hits)
  return {
    status: st.status,
    details: {
      count: st.count,
      tags: st.tags,
      sample: hits[0]?.line ?? null,
    },
  }
}

async function checkFirmware(ctx: CheckContext): Promise<CheckOut> {
  const map = await readManyMap(ctx.fs, [
    `${DMI}/bios_vendor`,
    `${DMI}/bios_version`,
    `${DMI}/bios_date`,
  ])
  const biosDate = map.get(`${DMI}/bios_date`)
  const ageYears = parseBiosDate(biosDate, new Date((ctx.now ?? Date.now)()))
  let pending = 0
  const fw = await ctx.exec('fwupdmgr', ['get-upgrades'], { timeoutMs: 8_000 })
  if (!fw.missing && fw.code === 0) {
    pending = countFwupdUpgrades(fw.output)
  }
  const info = {
    biosVendor: map.get(`${DMI}/bios_vendor`)?.trim() || null,
    biosVersion: map.get(`${DMI}/bios_version`)?.trim() || null,
    biosDate: biosDate?.trim() || null,
    ageYears,
    pendingUpdates: pending,
  }
  const st = firmwareStatus(info)
  return {
    status: st.status,
    details: {
      vendor: info.biosVendor,
      version: info.biosVersion,
      date: info.biosDate,
      ageYears: st.ageYears,
      pending: st.pending,
      fwupdMissing: fw.missing,
    },
  }
}

export const CHECKS: CheckDef[] = [
  { id: 'thermals', stage: STAGE_OF.thermals, run: checkThermals },
  { id: 'fans', stage: STAGE_OF.fans, run: checkFans },
  { id: 'battery', stage: STAGE_OF.battery, run: checkBattery },
  { id: 'drives', stage: STAGE_OF.drives, run: checkDrives },
  { id: 'capacity', stage: STAGE_OF.capacity, run: checkCapacity },
  { id: 'raid', stage: STAGE_OF.raid, run: checkRaid },
  { id: 'ecc', stage: STAGE_OF.ecc, run: checkEcc },
  { id: 'hardwareErrors', stage: STAGE_OF.hardwareErrors, run: checkHardwareErrors },
  { id: 'firmware', stage: STAGE_OF.firmware, run: checkFirmware },
]
