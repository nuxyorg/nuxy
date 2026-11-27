import type { CheckResult, Verdict } from '../types.ts'
import { readResults } from '../../shared/check-runner.ts'

export const SYSTEM_MONITOR_ID = 'com.nuxy.system-monitor'
export const DISK_USAGE_ID = 'com.nuxy.disk-usage'
export const PACKAGES_ID = 'com.nuxy.packages'
export const NETWORK_DOCTOR_ID = 'com.nuxy.network-doctor'
export const SPEED_TEST_ID = 'com.nuxy.speed-test'

/** Tools PC Health lists as a hub when they are installed (each one stays standalone). */
export const HUB_TOOL_IDS = [NETWORK_DOCTOR_ID, SPEED_TEST_ID, DISK_USAGE_ID] as const

/** First matching rule (severity order). */
export function diagnose(results: readonly CheckResult[]): Verdict {
  const r = readResults(results)
  const failed = (id: Parameters<typeof r.status>[0]) => r.status(id) === 'fail'
  const warned = (id: Parameters<typeof r.status>[0]) => r.status(id) === 'warn'

  if (failed('drives')) {
    return {
      rule: 'driveFailing',
      params: {
        used: r.num('drives', 'worstUsed') ?? 0,
        warnings: r.num('drives', 'warnings') ?? 0,
      },
      nextStep: { kind: 'copyCommand', command: 'sudo smartctl -a /dev/nvme0' },
    }
  }

  if (failed('raid')) {
    return {
      rule: 'raidDegraded',
      params: { degraded: r.num('raid', 'degraded') ?? 1 },
      nextStep: { kind: 'copyCommand', command: 'cat /proc/mdstat' },
    }
  }

  if (failed('thermals')) {
    return {
      rule: 'thermalCritical',
      params: {
        celsius: r.num('thermals', 'hottestC') ?? 0,
        label: r.str('thermals', 'hottest') ?? 'sensor',
      },
      nextStep: { kind: 'openTool', toolId: SYSTEM_MONITOR_ID, query: '' },
    }
  }

  if (failed('ecc')) {
    return {
      rule: 'eccUncorrected',
      params: { ue: r.num('ecc', 'ue') ?? 1, ce: r.num('ecc', 'ce') ?? 0 },
    }
  }

  if (failed('hardwareErrors')) {
    return {
      rule: 'hardwareErrors',
      params: {
        count: r.num('hardwareErrors', 'count') ?? 0,
        tags: r.str('hardwareErrors', 'tags') ?? '',
      },
      nextStep: {
        kind: 'copyCommand',
        command: 'journalctl -k -b -p err --no-pager | head',
      },
    }
  }

  if (failed('fans')) {
    return {
      rule: 'fansStopped',
      params: { stopped: r.num('fans', 'stopped') ?? 1 },
      nextStep: { kind: 'openTool', toolId: SYSTEM_MONITOR_ID, query: '' },
    }
  }

  if (failed('battery') || warned('battery')) {
    if (failed('battery') || (r.num('battery', 'worstPct') ?? 100) < 80) {
      return {
        rule: 'batteryWorn',
        params: { health: r.num('battery', 'worstPct') ?? 0 },
      }
    }
  }

  if (failed('capacity') || warned('capacity')) {
    return {
      rule: 'capacityTight',
      params: {
        pct: r.num('capacity', 'worstPct') ?? 0,
        target: r.str('capacity', 'worstTarget') ?? '/',
      },
      nextStep: { kind: 'openTool', toolId: DISK_USAGE_ID, query: '' },
    }
  }

  if (warned('firmware')) {
    return {
      rule: 'firmwareStale',
      params: {
        age: r.num('firmware', 'ageYears') ?? 0,
        pending: r.num('firmware', 'pending') ?? 0,
      },
      nextStep: { kind: 'copyCommand', command: 'fwupdmgr get-updates' },
    }
  }

  const anyWarn = results.some((x) => x.status === 'warn')
  if (anyWarn || failed('hardwareErrors')) {
    return { rule: 'someWarned', params: {} }
  }

  return { rule: 'healthy', params: {} }
}
