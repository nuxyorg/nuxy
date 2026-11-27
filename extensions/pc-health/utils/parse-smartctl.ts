import type { DriveReport } from '../types.ts'

/** What smartctl says about one disk; the check adds the verdict (`status`). */
export type SmartHealth = Omit<DriveReport, 'status'>

type Json = Record<string, unknown>

const obj = (v: unknown): Json | null => (v && typeof v === 'object' ? (v as Json) : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const str = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null

/** NVMe "data units" are thousands of 512-byte blocks. */
const NVME_DATA_UNIT_BYTES = 512_000

/** ATA attributes that report SSD life *remaining* (100 = new). */
const ATA_LIFE_LEFT = new Set([169, 177, 202, 231, 233])

function parseJson(raw: string): Json | null {
  try {
    return obj(JSON.parse(raw))
  } catch {
    return null
  }
}

/** `smartctl -j -a` for one disk; null when the reply holds no drive data. */
export function parseSmartctlJson(raw: string, deviceHint = ''): SmartHealth | null {
  const o = parseJson(raw)
  if (!o) return null
  const device = obj(o.device)
  const model = str(o.model_name) ?? str(o.model_family)
  const smart = obj(o.smart_status)
  const passed = smart && 'passed' in smart ? Boolean(smart.passed) : null
  // A permission error still answers in JSON, just without anything about the drive.
  if (model === null && passed === null) return null

  const nvme = obj(o.nvme_smart_health_information_log)
  const attrs = new Map<number, number>()
  const rows = obj(o.ata_smart_attributes)?.table
  for (const row of Array.isArray(rows) ? rows : []) {
    const r = obj(row)
    const id = num(r?.id)
    if (id === null) continue
    // Life-left attributes are judged on the normalized value; counters on raw.
    const value = ATA_LIFE_LEFT.has(id) ? num(r?.value) : num(obj(r?.raw)?.value)
    if (value !== null) attrs.set(id, value)
  }
  const attr = (...ids: number[]) => {
    for (const id of ids) if (attrs.has(id)) return attrs.get(id)!
    return null
  }

  const protocol = str(device?.protocol)
  const rotation = num(o.rotation_rate)
  const lifeLeft = attr(...ATA_LIFE_LEFT)
  const lbaWritten = attr(241)
  const blockSize = num(o.logical_block_size) ?? 512

  return {
    device: str(device?.name) ?? (deviceHint || 'disk'),
    protocol,
    model,
    serial: str(o.serial_number),
    firmware: str(o.firmware_version),
    capacityBytes: num(obj(o.user_capacity)?.bytes) ?? num(o.nvme_total_capacity),
    ssd: protocol === 'NVMe' ? true : rotation === null ? null : rotation === 0,
    passed,
    wearPct:
      num(nvme?.percentage_used) ??
      (lifeLeft !== null && lifeLeft >= 0 && lifeLeft <= 100 ? 100 - lifeLeft : null),
    spare: num(nvme?.available_spare),
    spareThreshold: num(nvme?.available_spare_threshold),
    criticalWarning: num(nvme?.critical_warning),
    mediaErrors: num(nvme?.media_errors),
    unsafeShutdowns: num(nvme?.unsafe_shutdowns) ?? attr(174, 192),
    reallocated: attr(5),
    pending: attr(197),
    uncorrectable: attr(198),
    temperatureC: num(obj(o.temperature)?.current) ?? num(nvme?.temperature) ?? attr(194, 190),
    powerOnHours: num(obj(o.power_on_time)?.hours) ?? num(nvme?.power_on_hours) ?? attr(9),
    powerCycles: num(o.power_cycle_count) ?? num(nvme?.power_cycles) ?? attr(12),
    writtenBytes:
      num(nvme?.data_units_written) !== null
        ? num(nvme?.data_units_written)! * NVME_DATA_UNIT_BYTES
        : lbaWritten !== null
          ? lbaWritten * blockSize
          : null,
  }
}

/** `smartctl --scan -j`: the disks smartctl can talk to. */
export function parseSmartScan(raw: string): Array<{ device: string; label: string }> {
  const devices = parseJson(raw)?.devices
  if (!Array.isArray(devices)) return []
  return devices.flatMap((d) => {
    const name = str(obj(d)?.name)
    return name ? [{ device: name, label: str(obj(d)?.info_name) ?? name }] : []
  })
}

/** Life used at which a drive is Caution / Bad. */
export const WEAR_WARN_PCT = 80
export const WEAR_FAIL_PCT = 95

/**
 * CrystalDiskInfo's three states: Bad when SMART fails, the drive is worn out,
 * NVMe raises a critical warning or spare drops under its threshold; Caution on
 * any bad-sector or media-error count, or heavy wear.
 */
export function driveStatus(d: SmartHealth): 'pass' | 'warn' | 'fail' {
  const over = (v: number | null, limit: number) => v !== null && v >= limit
  const any = (v: number | null) => v !== null && v > 0
  if (
    d.passed === false ||
    over(d.wearPct, WEAR_FAIL_PCT) ||
    any(d.criticalWarning) ||
    (d.spare !== null && d.spareThreshold !== null && d.spare < d.spareThreshold)
  ) {
    return 'fail'
  }
  if (
    over(d.wearPct, WEAR_WARN_PCT) ||
    any(d.reallocated) ||
    any(d.pending) ||
    any(d.uncorrectable) ||
    any(d.mediaErrors)
  ) {
    return 'warn'
  }
  return 'pass'
}

export function smartctlPermissionDenied(output: string, code: number | null): boolean {
  if (code === 0) return false
  const t = output.toLowerCase()
  return (
    t.includes('permission denied') ||
    t.includes('operation not permitted') ||
    code === 2 ||
    code === 4
  )
}
