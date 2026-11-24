// cspell:words baloo qbittorrent
import { describe, it, expect } from 'vitest'
import { levelOf, verdictOf, type GroupStat, type VerdictInput } from '../utils/verdict.ts'
import type { Psi, Sensor } from '../types.ts'

const GB = 1024 ** 3
const MB = 1024 ** 2

const psi = (avg10: number): Psi => ({
  some: { avg10, avg60: avg10, avg300: avg10, total: 0 },
  full: null,
})

const app = (key: string, over: Partial<GroupStat> = {}): GroupStat => ({
  key,
  name: key,
  cpuPct: 0,
  rssBytes: 0,
  ioBps: null,
  count: 1,
  growthBytes: 0,
  waiting: 0,
  ...over,
})

const APPS: GroupStat[] = [
  app('firefox', { cpuPct: 180, rssBytes: 3 * GB, count: 31 }),
  app('node', { cpuPct: 20, rssBytes: 11 * GB, growthBytes: 400 * MB }),
  app('baloo_file', { cpuPct: 5, rssBytes: 200 * MB, ioBps: 90 * MB }),
  app('code', { cpuPct: 40, rssBytes: 12 * GB }),
]

function input(over: Partial<VerdictInput> = {}): VerdictInput {
  return {
    pressure: { cpu: psi(1), memory: psi(0), io: psi(2) },
    cpuPct: 12,
    mem: {
      totalKb: 16 * 1024 * 1024,
      availableKb: 10 * 1024 * 1024,
      swapTotalKb: 0,
      swapFreeKb: 0,
    },
    swapInBps: 0,
    disks: [
      { name: 'nvme0n1', readBps: 0, writeBps: 0, busyPct: 3 },
      { name: 'sda', readBps: 0, writeBps: 0, busyPct: 1 },
    ],
    apps: APPS,
    sensors: [],
    cpuMhz: 3000,
    cpuMaxMhz: 5000,
    ...over,
  }
}

describe('levelOf', () => {
  it('uses the README thresholds', () => {
    expect(levelOf('cpu', 9.9)).toBe('calm')
    expect(levelOf('cpu', 10)).toBe('busy')
    expect(levelOf('cpu', 40)).toBe('busy')
    expect(levelOf('cpu', 40.1)).toBe('bottleneck')
    expect(levelOf('memory', 4)).toBe('calm')
    expect(levelOf('memory', 5)).toBe('busy')
    expect(levelOf('memory', 21)).toBe('bottleneck')
    expect(levelOf('io', 41)).toBe('bottleneck')
  })
})

describe('verdictOf with PSI', () => {
  it('all calm', () => {
    const v = verdictOf(input())
    expect(v).toMatchObject({ kind: 'calm', level: 'calm', source: 'psi', culprit: null })
  })

  it('CPU: names the app with the highest CPU %', () => {
    const v = verdictOf(input({ pressure: { cpu: psi(62), memory: psi(0), io: psi(0) } }))
    expect(v).toMatchObject({ kind: 'cpu', level: 'bottleneck', pct: 62 })
    expect(v.culprit).toMatchObject({ key: 'firefox', cpuPct: 180, count: 31 })
  })

  it('memory: names the app whose memory grows, with available memory and swap-in', () => {
    const v = verdictOf(
      input({
        pressure: { cpu: psi(0), memory: psi(30), io: psi(0) },
        swapInBps: 120 * MB,
        mem: { totalKb: 16 * 1024 * 1024, availableKb: 400 * 1024, swapTotalKb: 1, swapFreeKb: 0 },
      })
    )
    expect(v).toMatchObject({ kind: 'memory', level: 'bottleneck', swapInBps: 120 * MB })
    expect(v.availableBytes).toBe(400 * 1024 * 1024)
    expect(v.culprit?.key).toBe('node')
  })

  it('memory: without a growing app, the largest one', () => {
    const v = verdictOf(
      input({
        pressure: { cpu: psi(0), memory: psi(8), io: psi(0) },
        apps: APPS.map((a) => ({ ...a, growthBytes: 0 })),
      })
    )
    expect(v).toMatchObject({ kind: 'memory', level: 'busy' })
    expect(v.culprit?.key).toBe('code')
  })

  it('IO: names the biggest reader / writer and the busiest disk', () => {
    const v = verdictOf(
      input({
        pressure: { cpu: psi(0), memory: psi(0), io: psi(84) },
        disks: [
          { name: 'sda', readBps: 0, writeBps: 0, busyPct: 12 },
          { name: 'nvme0n1', readBps: 90 * MB, writeBps: 0, busyPct: 97 },
        ],
      })
    )
    expect(v).toMatchObject({ kind: 'io', level: 'bottleneck', pct: 84, systemIo: false })
    expect(v.culprit?.key).toBe('baloo_file')
    expect(v.disk).toEqual({ name: 'nvme0n1', busyPct: 97 })
  })

  it("IO from another user's process: a system process", () => {
    const v = verdictOf(
      input({
        pressure: { cpu: psi(0), memory: psi(0), io: psi(77) },
        apps: APPS.map((a) => ({ ...a, ioBps: null })),
      })
    )
    expect(v).toMatchObject({ kind: 'io', systemIo: true, culprit: null })
  })

  it('IO without a visible reader: the app with processes waiting on I/O (state D)', () => {
    const v = verdictOf(
      input({
        pressure: { cpu: psi(0), memory: psi(0), io: psi(77) },
        apps: [
          ...APPS.map((a) => ({ ...a, ioBps: null })),
          app('rsync', { ioBps: null, waiting: 2 }),
        ],
      })
    )
    expect(v).toMatchObject({ kind: 'io', systemIo: false })
    expect(v.culprit).toMatchObject({ key: 'rsync', waiting: 2 })
  })

  it('memory beats CPU when both are high (swapping causes CPU stalls)', () => {
    const v = verdictOf(input({ pressure: { cpu: psi(70), memory: psi(25), io: psi(0) } }))
    expect(v.kind).toBe('memory')
  })

  it('memory beats IO, IO beats CPU at the same level', () => {
    expect(verdictOf(input({ pressure: { cpu: psi(0), memory: psi(21), io: psi(90) } })).kind).toBe(
      'memory'
    )
    expect(verdictOf(input({ pressure: { cpu: psi(50), memory: psi(0), io: psi(45) } })).kind).toBe(
      'io'
    )
  })

  it('a higher level wins over the priority', () => {
    expect(verdictOf(input({ pressure: { cpu: psi(60), memory: psi(6), io: psi(0) } })).kind).toBe(
      'cpu'
    )
  })
})

describe('verdictOf without PSI', () => {
  const noPsi = { cpu: null, memory: null, io: null }

  it('CPU % above 90 is a bottleneck', () => {
    const v = verdictOf(input({ pressure: noPsi, cpuPct: 95 }))
    expect(v).toMatchObject({ kind: 'cpu', level: 'bottleneck', source: 'fallback', pct: 95 })
  })

  it('memory: less than 5 % available is a bottleneck', () => {
    const v = verdictOf(
      input({
        pressure: noPsi,
        mem: { totalKb: 1000, availableKb: 40, swapTotalKb: 0, swapFreeKb: 0 },
      })
    )
    expect(v).toMatchObject({ kind: 'memory', level: 'bottleneck', source: 'fallback', pct: 96 })
  })

  it('IO: the busiest disk', () => {
    const v = verdictOf(
      input({
        pressure: noPsi,
        disks: [{ name: 'sda', readBps: 0, writeBps: 0, busyPct: 93 }],
      })
    )
    expect(v).toMatchObject({ kind: 'io', level: 'bottleneck', source: 'fallback', pct: 93 })
  })

  it('all calm', () => {
    expect(verdictOf(input({ pressure: noPsi }))).toMatchObject({
      kind: 'calm',
      source: 'fallback',
    })
  })
})

describe('heat', () => {
  const cpu = (celsius: number, crit: number | null = 100): Sensor => ({
    chip: 'coretemp',
    label: 'Package id 0',
    kind: 'cpu',
    celsius,
    critCelsius: crit,
  })

  it('a sensor within 5 °C of its critical value: running hot', () => {
    const v = verdictOf(input({ sensors: [cpu(96)], cpuMhz: 4800 }))
    expect(v).toMatchObject({ kind: 'heat', level: 'busy' })
    expect(v.heat).toEqual({ label: 'Package id 0', celsius: 96, throttling: false })
  })

  it('a CPU without a critical value is hot from 95 °C (AMD Tctl)', () => {
    const v = verdictOf(
      input({
        sensors: [{ ...cpu(96, null), chip: 'k10temp', label: 'Tctl' }],
        cpuMhz: 4800,
      })
    )
    expect(v.kind).toBe('heat')
  })

  it('hot and well below the maximum clock: throttling wins over a busy resource', () => {
    const v = verdictOf(
      input({
        sensors: [cpu(98)],
        cpuMhz: 1800,
        cpuMaxMhz: 5000,
        pressure: { cpu: psi(60), memory: psi(0), io: psi(0) },
      })
    )
    expect(v).toMatchObject({ kind: 'heat', level: 'bottleneck' })
    expect(v.heat?.throttling).toBe(true)
  })

  it('hot without throttling does not hide a bottleneck', () => {
    const v = verdictOf(
      input({
        sensors: [cpu(97)],
        cpuMhz: 4900,
        pressure: { cpu: psi(60), memory: psi(0), io: psi(0) },
      })
    )
    expect(v.kind).toBe('cpu')
    expect(v.heat?.celsius).toBe(97)
  })

  it('a cool machine has no heat', () => {
    expect(verdictOf(input({ sensors: [cpu(60)] })).heat).toBeNull()
  })
})
