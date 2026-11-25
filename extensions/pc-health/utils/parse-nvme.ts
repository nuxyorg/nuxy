export interface NvmeHealth {
  name: string
  criticalWarning: number
  availableSpare: number | null
  availableSpareThreshold: number | null
  percentageUsed: number | null
}

function parseNum(text: string | null | undefined): number | null {
  const t = text?.trim() ?? ''
  if (t === '') return null
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}

/**
 * Build health from sysfs NVMe attribute files.
 * Paths are typically under `/sys/class/nvme/<name>/`.
 */
export function parseNvmeSysfs(
  name: string,
  attrs: {
    critical_warning?: string | null
    available_spare?: string | null
    available_spare_threshold?: string | null
    percentage_used?: string | null
  }
): NvmeHealth | null {
  const criticalWarning = parseNum(attrs.critical_warning)
  if (criticalWarning === null) return null
  return {
    name,
    criticalWarning,
    availableSpare: parseNum(attrs.available_spare),
    availableSpareThreshold: parseNum(attrs.available_spare_threshold),
    percentageUsed: parseNum(attrs.percentage_used),
  }
}

/** Wear (percentage_used) at/above this → warn; critical_warning ≠ 0 → fail. */
export const NVME_WARN_USED = 80
export const NVME_FAIL_USED = 95

export function nvmeDriveStatus(drives: readonly NvmeHealth[]): {
  status: 'pass' | 'warn' | 'fail' | 'skip'
  worstUsed: number | null
  warnings: number
} {
  if (drives.length === 0) return { status: 'skip', worstUsed: null, warnings: 0 }
  let status: 'pass' | 'warn' | 'fail' = 'pass'
  let worstUsed: number | null = null
  let warnings = 0
  for (const d of drives) {
    if (d.criticalWarning !== 0) {
      status = 'fail'
      warnings++
    }
    if (
      d.availableSpare !== null &&
      d.availableSpareThreshold !== null &&
      d.availableSpare <= d.availableSpareThreshold
    ) {
      status = 'fail'
      warnings++
    }
    if (d.percentageUsed !== null) {
      if (worstUsed === null || d.percentageUsed > worstUsed) worstUsed = d.percentageUsed
      if (d.percentageUsed >= NVME_FAIL_USED) status = 'fail'
      else if (d.percentageUsed >= NVME_WARN_USED && status === 'pass') status = 'warn'
    }
  }
  return { status, worstUsed, warnings }
}
