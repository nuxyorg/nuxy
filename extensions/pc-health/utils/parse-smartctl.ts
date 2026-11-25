export interface SmartHealth {
  device: string
  passed: boolean | null
  model: string | null
  serial: string | null
  /** ATA attribute 233 / NVMe percentage used when present. */
  wearPct: number | null
  reallocated: number | null
}

/** Parse `smartctl -j -H` / `-A` JSON (subset). */
export function parseSmartctlJson(raw: string, deviceHint = ''): SmartHealth | null {
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return null
  }
  if (!data || typeof data !== 'object') return null
  const o = data as Record<string, unknown>

  const device =
    (typeof o.device === 'object' &&
    o.device &&
    typeof (o.device as { name?: unknown }).name === 'string'
      ? (o.device as { name: string }).name
      : null) ||
    deviceHint ||
    'disk'

  let passed: boolean | null = null
  const smart = o.smart_status
  if (smart && typeof smart === 'object' && 'passed' in smart) {
    passed = Boolean((smart as { passed: unknown }).passed)
  }

  const model =
    typeof o.model_name === 'string'
      ? o.model_name
      : typeof o.model_name === 'number'
        ? String(o.model_name)
        : null
  const serial = typeof o.serial_number === 'string' ? o.serial_number : null

  let wearPct: number | null = null
  let reallocated: number | null = null

  const nvme = o.nvme_smart_health_information_log
  if (nvme && typeof nvme === 'object') {
    const used = (nvme as { percentage_used?: unknown }).percentage_used
    if (typeof used === 'number' && Number.isFinite(used)) wearPct = used
  }

  const table = o.ata_smart_attributes
  if (table && typeof table === 'object') {
    const rows = (table as { table?: unknown }).table
    if (Array.isArray(rows)) {
      for (const row of rows) {
        if (!row || typeof row !== 'object') continue
        const r = row as { id?: unknown; name?: unknown; raw?: { value?: unknown } }
        const id = typeof r.id === 'number' ? r.id : null
        const name = typeof r.name === 'string' ? r.name.toLowerCase() : ''
        const rawVal =
          r.raw && typeof r.raw.value === 'number' && Number.isFinite(r.raw.value)
            ? r.raw.value
            : null
        if (rawVal === null) continue
        if (id === 5 || name.includes('reallocated')) reallocated = rawVal
        if (
          id === 233 ||
          name.includes('media_wear') ||
          name.includes('wear_leveling') ||
          name.includes('percent_lifetime')
        ) {
          // Some vendors report remaining life; others wear. Prefer values that look like %.
          if (rawVal >= 0 && rawVal <= 100) wearPct = wearPct ?? 100 - rawVal
        }
      }
    }
  }

  return { device, passed, model, serial, wearPct, reallocated }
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
