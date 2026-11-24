// cspell:words coretemp zenpower nouveau radeon cputemp acpitz thinkpad asus
import type { Sensor, SensorKind } from '../types.ts'

const KINDS: Array<[RegExp, SensorKind]> = [
  [/^(k10temp|coretemp|zenpower|cpu_thermal|k8temp|via_cputemp)$/, 'cpu'],
  [/^(amdgpu|radeon|nouveau|i915|xe)$/, 'gpu'],
  [/^nvme$/, 'nvme'],
  [/^(nct\d+|it\d+|asus.*|w83\w+|f71\w+|acpitz|thinkpad|dell_smm)$/, 'board'],
]

/** What a hwmon chip measures, from its `name`. */
export function sensorKind(chip: string): SensorKind {
  for (const [re, kind] of KINDS) if (re.test(chip)) return kind
  return 'other'
}

/** Millidegrees → °C with two decimals; null when missing or not a number. */
function thousandthsToCelsius(text: string | null): number | null {
  const t = text?.trim() ?? ''
  if (t === '') return null
  const n = Number(t)
  return Number.isFinite(n) ? Math.round(n / 10) / 100 : null
}

/** One `temp<N>_input` (millidegrees) with its `_label` and `_crit`. */
export function parseSensor(
  chip: string,
  label: string | null,
  input: string,
  crit: string | null
): Sensor | null {
  const celsius = thousandthsToCelsius(input)
  if (celsius === null) return null
  const c = thousandthsToCelsius(crit)
  return {
    chip,
    label: label?.trim() || chip,
    kind: sensorKind(chip),
    celsius,
    critCelsius: c !== null && c > 0 ? c : null,
  }
}

const PACKAGE_LABELS = /^(Tctl|Tdie|Package id \d+|CPU|Physical id \d+)$/i

/** The CPU package sensor (`Tctl`, `Package id 0`), else the hottest CPU sensor. */
export function cpuPackage(sensors: readonly Sensor[]): Sensor | null {
  const cpu = sensors.filter((s) => s.kind === 'cpu')
  if (cpu.length === 0) return null
  return (
    cpu.find((s) => PACKAGE_LABELS.test(s.label)) ??
    cpu.reduce((a, b) => (b.celsius > a.celsius ? b : a))
  )
}

/** Board sensors outside this range are unconnected inputs (0 °C, 4 °C, 127 °C). */
const PLAUSIBLE = { min: 10, max: 120 }

/**
 * The sensors worth a line: the CPU package, each GPU and drive, and the hottest plausible
 * motherboard sensor.
 */
export function keySensors(sensors: readonly Sensor[]): Sensor[] {
  const out: Sensor[] = []
  const cpu = cpuPackage(sensors)
  if (cpu) out.push(cpu)
  out.push(...sensors.filter((s) => s.kind === 'gpu' || s.kind === 'nvme'))
  const board = sensors.filter(
    (s) => s.kind === 'board' && s.celsius >= PLAUSIBLE.min && s.celsius <= PLAUSIBLE.max
  )
  if (board.length) out.push(board.reduce((a, b) => (b.celsius > a.celsius ? b : a)))
  return out
}
