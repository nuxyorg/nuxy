import type { BatterySample } from '../types.ts'

/**
 * `/sys/class/power_supply/<name>/uevent` of the system battery. Peripherals (a mouse or a
 * keyboard: `SCOPE=Device`) and mains adapters give null.
 * Units: µW, µWh, µA, µAh, µV.
 */
export function parseBattery(text: string): BatterySample | null {
  const f = new Map<string, string>()
  for (const line of text.split('\n')) {
    const eq = line.indexOf('=')
    if (eq > 0) f.set(line.slice(0, eq).replace(/^POWER_SUPPLY_/, ''), line.slice(eq + 1).trim())
  }
  if (f.get('TYPE') !== 'Battery' || f.get('SCOPE') === 'Device' || f.get('PRESENT') === '0') {
    return null
  }
  const n = (k: string): number | null => {
    const v = f.get(k)
    if (v === undefined || v === '') return null
    const x = Number(v)
    return Number.isFinite(x) ? x : null
  }
  const status = f.get('STATUS') ?? 'Unknown'
  const current = n('CURRENT_NOW')
  const voltage = n('VOLTAGE_NOW')
  let microWatts = n('POWER_NOW')
  if (microWatts === null && current !== null && voltage !== null) {
    microWatts = (current * voltage) / 1e6
  }
  if (microWatts !== null) microWatts = Math.abs(microWatts)

  // Remaining and full amounts, with the rate in the same unit (µWh with µW, µAh with µA).
  let now = n('ENERGY_NOW')
  let full = n('ENERGY_FULL')
  let rate = microWatts
  if (now === null) {
    now = n('CHARGE_NOW')
    full = n('CHARGE_FULL')
    rate = current === null ? null : Math.abs(current)
  }
  const capacity = n('CAPACITY')
  const percent =
    capacity !== null ? capacity : now !== null && full ? Math.round((now / full) * 100) : null
  const minutes = (amount: number | null): number | null =>
    amount !== null && rate !== null && rate > 0 ? Math.round((amount / rate) * 60) : null
  return {
    name: f.get('NAME') ?? 'BAT',
    percent,
    status,
    watts: microWatts === null ? null : Math.round(microWatts / 1e4) / 100,
    minutesToEmpty: status === 'Discharging' ? minutes(now) : null,
    minutesToFull:
      status === 'Charging' && now !== null && full !== null ? minutes(full - now) : null,
  }
}
