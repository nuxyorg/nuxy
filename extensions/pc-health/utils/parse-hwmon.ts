// cspell:words coretemp zenpower nouveau radeon cputemp acpitz thinkpad

export type SensorKind = 'cpu' | 'gpu' | 'nvme' | 'board' | 'other'

export interface TempSensor {
  chip: string
  label: string
  kind: SensorKind
  celsius: number
  critCelsius: number | null
}

export interface FanSensor {
  chip: string
  label: string
  rpm: number
}

const KINDS: Array<[RegExp, SensorKind]> = [
  [/^(k10temp|coretemp|zenpower|cpu_thermal|k8temp|via_cputemp)$/, 'cpu'],
  [/^(amdgpu|radeon|nouveau|i915|xe)$/, 'gpu'],
  [/^nvme$/, 'nvme'],
  [/^(nct\d+|it\d+|asus.*|w83\w+|f71\w+|acpitz|thinkpad|dell_smm)$/, 'board'],
]

export function sensorKind(chip: string): SensorKind {
  for (const [re, kind] of KINDS) if (re.test(chip)) return kind
  return 'other'
}

function thousandthsToCelsius(text: string | null | undefined): number | null {
  const t = text?.trim() ?? ''
  if (t === '') return null
  const n = Number(t)
  return Number.isFinite(n) ? Math.round(n / 10) / 100 : null
}

export function parseTempSensor(
  chip: string,
  label: string | null,
  input: string,
  crit: string | null
): TempSensor | null {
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

export function parseFanSensor(
  chip: string,
  label: string | null,
  input: string
): FanSensor | null {
  const t = input.trim()
  if (t === '') return null
  const rpm = Number(t)
  if (!Number.isFinite(rpm) || rpm < 0) return null
  return { chip, label: label?.trim() || chip, rpm: Math.round(rpm) }
}

/** Within this many °C of crit → warn; at/over → fail. */
export const THERMAL_NEAR_CRIT_C = 5

export function thermalStatus(sensors: readonly TempSensor[]): {
  status: 'pass' | 'warn' | 'fail'
  hottest: TempSensor | null
  nearCrit: number
} {
  if (sensors.length === 0) return { status: 'pass', hottest: null, nearCrit: 0 }
  let status: 'pass' | 'warn' | 'fail' = 'pass'
  let nearCrit = 0
  let hottest: TempSensor | null = null
  for (const s of sensors) {
    if (!hottest || s.celsius > hottest.celsius) hottest = s
    if (s.critCelsius === null) continue
    if (s.celsius >= s.critCelsius) {
      status = 'fail'
      nearCrit++
    } else if (s.celsius >= s.critCelsius - THERMAL_NEAR_CRIT_C) {
      if (status !== 'fail') status = 'warn'
      nearCrit++
    }
  }
  return { status, hottest, nearCrit }
}

/** Fans at 0 RPM while any CPU/GPU is at least this hot → fail. */
export const FAN_HOT_C = 70

export function fanStatus(
  fans: readonly FanSensor[],
  temps: readonly TempSensor[]
): { status: 'pass' | 'warn' | 'fail' | 'skip'; stopped: number; maxRpm: number } {
  if (fans.length === 0) return { status: 'skip', stopped: 0, maxRpm: 0 }
  const stopped = fans.filter((f) => f.rpm === 0).length
  const maxRpm = Math.max(...fans.map((f) => f.rpm))
  const hot = temps.some((t) => (t.kind === 'cpu' || t.kind === 'gpu') && t.celsius >= FAN_HOT_C)
  if (stopped > 0 && hot) return { status: 'fail', stopped, maxRpm }
  if (stopped > 0) return { status: 'warn', stopped, maxRpm }
  return { status: 'pass', stopped, maxRpm }
}
