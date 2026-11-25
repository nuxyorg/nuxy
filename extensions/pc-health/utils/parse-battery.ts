export interface BatteryWear {
  name: string
  /** 0…100 capacity remaining vs design; null when design unknown. */
  healthPct: number | null
  cycles: number | null
  energyFull: number | null
  energyDesign: number | null
}

/** Parse a power_supply uevent blob into wear metrics. */
export function parseBatteryUevent(name: string, uevent: string): BatteryWear | null {
  const map = new Map<string, string>()
  for (const line of uevent.split('\n')) {
    const i = line.indexOf('=')
    if (i <= 0) continue
    map.set(line.slice(0, i).trim(), line.slice(i + 1).trim())
  }
  const type = map.get('POWER_SUPPLY_TYPE') ?? map.get('TYPE')
  if (type && type.toLowerCase() !== 'battery') return null

  const num = (keys: string[]): number | null => {
    for (const k of keys) {
      const v = map.get(k)
      if (v === undefined || v === '') continue
      const n = Number(v)
      if (Number.isFinite(n)) return n
    }
    return null
  }

  const energyFull = num(['POWER_SUPPLY_ENERGY_FULL', 'POWER_SUPPLY_CHARGE_FULL'])
  const energyDesign = num(['POWER_SUPPLY_ENERGY_FULL_DESIGN', 'POWER_SUPPLY_CHARGE_FULL_DESIGN'])
  const cycles = num(['POWER_SUPPLY_CYCLE_COUNT'])

  let healthPct: number | null = null
  if (energyFull !== null && energyDesign !== null && energyDesign > 0) {
    healthPct = Math.round((1000 * energyFull) / energyDesign) / 10
  }

  if (healthPct === null && cycles === null && energyFull === null) return null

  return { name, healthPct, cycles, energyFull, energyDesign }
}

/** Wear above this % lost (health below 100 − this) → warn; below 70% health → fail. */
export const BATTERY_WARN_HEALTH = 80
export const BATTERY_FAIL_HEALTH = 70

export function batteryStatus(bats: readonly BatteryWear[]): {
  status: 'pass' | 'warn' | 'fail' | 'skip'
  worstPct: number | null
} {
  if (bats.length === 0) return { status: 'skip', worstPct: null }
  const pcts = bats.map((b) => b.healthPct).filter((p): p is number => p !== null)
  if (pcts.length === 0) return { status: 'pass', worstPct: null }
  const worstPct = Math.min(...pcts)
  if (worstPct < BATTERY_FAIL_HEALTH) return { status: 'fail', worstPct }
  if (worstPct <= BATTERY_WARN_HEALTH) return { status: 'warn', worstPct }
  return { status: 'pass', worstPct }
}
