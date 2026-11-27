import type { DriveReport, CheckResult, HealthSettings, Stage } from '../types.ts'
import { STAGE_OF } from '../types.ts'
import type { CheckDefBase, CheckOutcomeOf } from '../../shared/check-runner.ts'
import type { Exec } from '../../shared/shell-exec.ts'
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
import {
  driveStatus,
  parseSmartScan,
  parseSmartctlJson,
  smartctlPermissionDenied,
  type SmartHealth,
} from './parse-smartctl.ts'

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

export type CheckOut = CheckOutcomeOf<CheckResult>

export type CheckDef = CheckDefBase<CheckResult, Stage, CheckContext>

const HWMON = '/sys/class/hwmon'
const POWER = '/sys/class/power_supply'
const NVME = '/sys/class/nvme'
const EDAC = '/sys/devices/system/edac/mc'
const DMI = '/sys/class/dmi/id'
const MDSTAT = '/proc/mdstat'
const BLOCK = '/sys/block'

/** Chips that sit on a memory module; an unlabeled reading from one is a "DIMM". */
const MEMORY_CHIPS = /^(spd5118|jc42|ee1004)$/

const hwmonNumber = (dir: string) => Number(dir.match(/\d+$/)?.[0] ?? Infinity)

async function collectHwmon(fs: HealthFs): Promise<{ temps: TempSensor[]; fans: FanSensor[] }> {
  const dirs = (await safeReadDir(fs, HWMON))
    .filter((c) => c.isDir || c.name.startsWith('hwmon'))
    .sort((a, b) => hwmonNumber(a.name) - hwmonNumber(b.name))
  const temps: TempSensor[] = []
  const fans: FanSensor[] = []

  const chips = await Promise.all(
    dirs.map(async (dir) => {
      const base = `${HWMON}/${dir.name}`
      const names = (await safeReadDir(fs, base)).map((e) => e.name)
      const paths = [
        `${base}/name`,
        ...names.filter((n) => /^(temp|fan)\d+_/.test(n)).map((n) => `${base}/${n}`),
      ]
      const map = await readManyMap(fs, paths)
      const chipName = (map.get(`${base}/name`) ?? dir.name).trim() || dir.name
      return { base, names, map, chipName }
    })
  )

  // Two DIMMs or two NVMe drives each get their own hwmon with the same chip name.
  const total = new Map<string, number>()
  for (const c of chips) total.set(c.chipName, (total.get(c.chipName) ?? 0) + 1)
  const seen = new Map<string, number>()

  for (const { base, names, map, chipName } of chips) {
    const nth = (seen.get(chipName) ?? 0) + 1
    seen.set(chipName, nth)
    const repeated = (total.get(chipName) ?? 0) > 1
    const memory = MEMORY_CHIPS.test(chipName)
    /** "Composite (nvme 2)", "DIMM 1 (spd5118)", "Fan 3 (nct6799)", or the bare chip. */
    const display = (label: string) => {
      if (label === chipName && memory) return `DIMM${repeated ? ` ${nth}` : ''} (${chipName})`
      const chip = repeated ? `${chipName} ${nth}` : chipName
      return label === chipName ? chip : `${label} (${chip})`
    }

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
        map.get(`${base}/temp${i}_crit`) ?? null,
        map.get(`${base}/temp${i}_max`) ?? null
      )
      if (s) temps.push({ ...s, name: display(s.label) })
    }
    for (const i of fanIdx) {
      const s = parseFanSensor(
        chipName,
        map.get(`${base}/fan${i}_label`) ?? null,
        map.get(`${base}/fan${i}_input`) ?? '',
        i
      )
      if (s) fans.push({ ...s, name: display(s.label) })
    }
  }
  return { temps, fans }
}

/** The unique display name `collectHwmon` gave the sensor; "Tctl (k10temp)" otherwise. */
const sensorName = (s: { chip: string; label: string; name?: string }) =>
  s.name ?? (s.label === s.chip ? s.chip : `${s.label} (${s.chip})`)

async function checkThermals(ctx: CheckContext): Promise<CheckOut> {
  const { temps } = await collectHwmon(ctx.fs)
  const st = thermalStatus(temps)
  return {
    status: st.status,
    details: {
      count: temps.length,
      nearCrit: st.nearCrit,
      hottestC: st.hottest?.celsius ?? null,
      hottest: st.hottest ? sensorName(st.hottest) : null,
      critC: st.hottest?.critCelsius ?? null,
    },
    readings: [...temps]
      .sort((a, b) => b.celsius - a.celsius)
      .map((s) => ({
        label: sensorName(s),
        value: s.celsius,
        unit: 'celsius' as const,
        crit: s.critCelsius,
        max: s.maxCelsius,
      })),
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
    readings: fans.map((s) => ({ label: sensorName(s), value: s.rpm, unit: 'rpm' as const })),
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

/** Printed between disks when one pkexec call reads them all. */
export const SMART_SEPARATOR = '--nuxy-smart-next--'

/** Tried when `smartctl --scan` lists nothing (old smartctl, odd bridges). */
const FALLBACK_DEVICES = ['/dev/nvme0', '/dev/sda']

const SMART_TIMEOUT_MS = 8_000

/** A disk listed by the scan but not readable: shown as "needs root". */
function unreadDrive(device: string): DriveReport {
  return {
    device,
    protocol: null,
    model: null,
    serial: null,
    firmware: null,
    capacityBytes: null,
    ssd: null,
    passed: null,
    wearPct: null,
    spare: null,
    spareThreshold: null,
    criticalWarning: null,
    mediaErrors: null,
    unsafeShutdowns: null,
    reallocated: null,
    pending: null,
    uncorrectable: null,
    temperatureC: null,
    powerOnHours: null,
    powerCycles: null,
    writtenBytes: null,
    status: null,
  }
}

/**
 * Read every disk. With `elevatedSmart`, one `pkexec sh` loop reads them all so
 * the user sees a single password prompt; device names go in as arguments.
 */
async function readSmart(
  ctx: CheckContext,
  devices: string[]
): Promise<{ health: Map<string, SmartHealth>; denied: boolean; missing: boolean }> {
  const health = new Map<string, SmartHealth>()
  if (ctx.elevatedSmart) {
    const script = `for d in "$@"; do smartctl -j -a "$d"; printf '\\n%s\\n' '${SMART_SEPARATOR}'; done`
    const res = await ctx.exec('pkexec', ['sh', '-c', script, 'sh', ...devices], {
      timeoutMs: SMART_TIMEOUT_MS * devices.length + 30_000,
    })
    if (res.missing) return { health, denied: false, missing: true }
    res.output.split(SMART_SEPARATOR).forEach((chunk, i) => {
      const h = devices[i] ? parseSmartctlJson(chunk, devices[i]) : null
      if (h) health.set(devices[i]!, h)
    })
    return { health, denied: health.size === 0, missing: false }
  }
  let denied = false
  for (const dev of devices) {
    if (ctx.signal.aborted) break
    const res = await ctx.exec('smartctl', ['-j', '-a', dev], { timeoutMs: SMART_TIMEOUT_MS })
    if (res.missing) return { health, denied, missing: true }
    // smartctl sets exit bits for logged errors too: trust the JSON, not the code.
    const h = parseSmartctlJson(res.output, dev)
    if (h) health.set(dev, h)
    else if (smartctlPermissionDenied(res.output, res.code)) denied = true
  }
  return { health, denied, missing: false }
}

/** NVMe health from sysfs, for machines without smartctl (most kernels expose none). */
async function sysfsDrives(ctx: CheckContext): Promise<CheckOut | null> {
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
  if (drives.length === 0) return null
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

async function checkDrives(ctx: CheckContext): Promise<CheckOut> {
  const scan = await ctx.exec('smartctl', ['--scan', '-j'], { timeoutMs: SMART_TIMEOUT_MS })
  if (scan.missing) {
    return (
      (await sysfsDrives(ctx)) ?? {
        status: 'skipped',
        reason: 'missing',
        details: { missing: 'smartctl' },
      }
    )
  }
  const scanned = parseSmartScan(scan.output).map((d) => d.device)
  const devices = scanned.length > 0 ? scanned : FALLBACK_DEVICES
  const { health, denied, missing } = await readSmart(ctx, devices)
  if (missing) {
    return {
      status: 'skipped',
      reason: 'missing',
      details: { missing: ctx.elevatedSmart ? 'pkexec' : 'smartctl' },
    }
  }

  // Fallback paths that do not exist are dropped; scanned disks always show.
  const reports: DriveReport[] = devices.flatMap((dev) => {
    const h = health.get(dev)
    if (h) return [{ ...h, status: driveStatus(h) }]
    return scanned.length > 0 ? [unreadDrive(dev)] : []
  })
  const read = reports.filter((d) => d.status !== null)

  if (read.length === 0) {
    if (denied) {
      return {
        status: 'skipped',
        reason: 'needsPrivileges',
        details: { count: reports.length, missing: null },
        drives: reports,
      }
    }
    return { status: 'skipped', reason: 'noHardware', details: { count: 0 } }
  }

  const status: CheckOut['status'] = read.some((d) => d.status === 'fail')
    ? 'fail'
    : read.some((d) => d.status === 'warn')
      ? 'warn'
      : 'pass'
  const wear = read.map((d) => d.wearPct).filter((v): v is number => v !== null)
  const realloc = read.map((d) => d.reallocated).filter((v): v is number => v !== null)
  return {
    status,
    details: {
      count: reports.length,
      source: 'smartctl',
      passed: read.every((d) => d.passed !== false),
      worstUsed: wear.length > 0 ? Math.max(...wear) : null,
      reallocated: realloc.length > 0 ? Math.max(...realloc) : null,
      warnings: read.filter((d) => d.status !== 'pass').length,
      unread: reports.length - read.length,
    },
    drives: reports,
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
