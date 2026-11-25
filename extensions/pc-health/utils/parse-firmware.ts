export interface FirmwareInfo {
  biosVendor: string | null
  biosVersion: string | null
  biosDate: string | null
  /** Years since biosDate (approx); null when unparseable. */
  ageYears: number | null
  pendingUpdates: number
}

/** Parse DMI-style `mm/dd/yyyy` or `yyyy-mm-dd` BIOS dates. */
export function parseBiosDate(raw: string | null | undefined, now = new Date()): number | null {
  const t = raw?.trim() ?? ''
  if (!t) return null
  let y: number | null = null
  let m: number | null = null
  let d: number | null = null
  const us = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
  const iso = t.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (us) {
    m = Number(us[1])
    d = Number(us[2])
    y = Number(us[3])
  } else if (iso) {
    y = Number(iso[1])
    m = Number(iso[2])
    d = Number(iso[3])
  } else {
    return null
  }
  if (!y || !m || !d) return null
  const then = Date.UTC(y, m - 1, d)
  if (!Number.isFinite(then)) return null
  const years = (now.getTime() - then) / (365.25 * 24 * 3600 * 1000)
  return Math.round(years * 10) / 10
}

/** Count upgradeable devices from `fwupdmgr get-upgrades` text. */
export function countFwupdUpgrades(text: string): number {
  const t = text.trim()
  if (!t || /no upgrades|no updatable/i.test(t)) return 0
  // Each device block usually starts with a Guid or "│" tree; count "Upgrade" lines.
  const upgrades = t.match(/\bUpgrade\b/gi)
  if (upgrades && upgrades.length > 0) return upgrades.length
  // Fallback: non-empty output with a version line implies at least one.
  return /Version/i.test(t) ? 1 : 0
}

export const FIRMWARE_WARN_YEARS = 5

export function firmwareStatus(info: FirmwareInfo): {
  status: 'pass' | 'warn'
  ageYears: number | null
  pending: number
} {
  const pending = info.pendingUpdates
  const age = info.ageYears
  if (pending > 0) return { status: 'warn', ageYears: age, pending }
  if (age !== null && age >= FIRMWARE_WARN_YEARS) {
    return { status: 'warn', ageYears: age, pending }
  }
  return { status: 'pass', ageYears: age, pending: 0 }
}
