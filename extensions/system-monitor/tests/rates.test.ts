import { describe, it, expect } from 'vitest'
import { Ring } from '../utils/ring.ts'
import {
  coreRates,
  counterDelta,
  cpuPct,
  diskRates,
  netRates,
  procRates,
  swapRates,
  type ProcCounters,
} from '../utils/rates.ts'
import { parseCpuStat } from '../utils/parse-stat.ts'
import { PROC_STAT_A, PROC_STAT_B } from './fixtures.ts'

describe('Ring', () => {
  it('keeps the last N values, oldest first', () => {
    const r = new Ring(3)
    expect(r.values()).toEqual([])
    for (const v of [1, 2, 3, 4]) r.push(v)
    expect(r.values()).toEqual([2, 3, 4])
    r.push(null)
    expect(r.values()).toEqual([3, 4, null])
    r.clear()
    expect(r.values()).toEqual([])
  })

  it('holds 60 values by default', () => {
    const r = new Ring()
    for (let i = 0; i < 70; i++) r.push(i)
    expect(r.values()).toHaveLength(60)
    expect(r.values()[0]).toBe(10)
  })
})

describe('counters', () => {
  it('a counter that went backwards (wrap-around, reset) gives 0, never a negative rate', () => {
    expect(counterDelta(100, 250)).toBe(150)
    expect(counterDelta(4294967290, 10)).toBe(0)
  })
})

describe('CPU', () => {
  const a = parseCpuStat(PROC_STAT_A)
  const b = parseCpuStat(PROC_STAT_B)

  it('total CPU % from jiffy deltas', () => {
    // 50 busy jiffies out of 200 over both cores.
    expect(cpuPct(a.all, b.all)).toBe(25)
    expect(cpuPct(a.all, a.all)).toBe(0)
  })

  it('per core, by CPU index', () => {
    expect(coreRates(a, b)).toEqual([50, 0])
  })

  it('a CPU going offline between samples has no value', () => {
    const before = parseCpuStat('cpu  0 0 0 0\ncpu0 0 0 0 0\ncpu1 0 0 0 0\ncpu2 0 0 0 0\n')
    const after = parseCpuStat('cpu  0 0 0 0\ncpu0 10 0 0 10\ncpu2 20 0 0 0\n')
    expect(coreRates(before, after)).toEqual([50, null, 100])
  })
})

describe('disk, network, swap', () => {
  it('disk read / write bytes per second and busy %', () => {
    const prev = [{ name: 'sda', readSectors: 0, writeSectors: 0, ioMs: 0 }]
    const next = [{ name: 'sda', readSectors: 2048, writeSectors: 4096, ioMs: 250 }]
    expect(diskRates(prev, next, 0.5)).toEqual([
      { name: 'sda', readBps: 2097152, writeBps: 4194304, busyPct: 50 },
    ])
  })

  it('a disk that just appeared has no rate yet', () => {
    expect(diskRates([], [{ name: 'sdb', readSectors: 9, writeSectors: 9, ioMs: 9 }], 1)).toEqual([
      { name: 'sdb', readBps: 0, writeBps: 0, busyPct: 0 },
    ])
  })

  it('network bytes per second; a wrapped counter gives 0', () => {
    const prev = [
      { name: 'eno1', rxBytes: 1000, txBytes: 4294967000 },
      { name: 'wg0', rxBytes: 0, txBytes: 0 },
    ]
    const next = [
      { name: 'eno1', rxBytes: 3000, txBytes: 100 },
      { name: 'wg0', rxBytes: 500, txBytes: 50 },
    ]
    expect(netRates(prev, next, 2)).toEqual([
      { name: 'eno1', rxBps: 1000, txBps: 0 },
      { name: 'wg0', rxBps: 250, txBps: 25 },
    ])
  })

  it('swap-in and swap-out bytes per second', () => {
    expect(swapRates({ pswpin: 10, pswpout: 0 }, { pswpin: 30, pswpout: 5 }, 2, 4096)).toEqual({
      inBps: 40960,
      outBps: 10240,
    })
  })
})

describe('processes', () => {
  const proc = (
    pid: number,
    startTime: number,
    cpuTicks: number,
    io: [number, number] | null
  ): [number, ProcCounters] => [
    pid,
    { pid, startTime, cpuTicks, io: io ? { readBytes: io[0], writeBytes: io[1] } : null },
  ]

  it('CPU % (100 % = one core) and IO bytes per second', () => {
    const prev = new Map([proc(10, 5, 100, [0, 0])])
    const next = new Map([proc(10, 5, 250, [1000, 3000])])
    // 100 ticks per core elapsed over 2 s.
    expect(procRates(prev, next, 100, 2).get(10)).toEqual({ cpuPct: 150, ioBps: 2000 })
  })

  it('IO is null when the process is not ours (io unreadable)', () => {
    const prev = new Map([proc(10, 5, 100, null)])
    const next = new Map([proc(10, 5, 110, null)])
    expect(procRates(prev, next, 100, 1).get(10)).toEqual({ cpuPct: 10, ioBps: null })
  })

  it('a new process and a process that exited have no rate', () => {
    const prev = new Map([proc(10, 5, 100, null)])
    const next = new Map([proc(11, 7, 100, null)])
    const r = procRates(prev, next, 100, 1)
    expect(r.get(11)).toEqual({ cpuPct: 0, ioBps: null })
    expect(r.has(10)).toBe(false)
  })

  it('a recycled PID (new start time) never inherits the old counters', () => {
    const prev = new Map([proc(10, 5, 100, [0, 0])])
    const next = new Map([proc(10, 900, 40, [500, 0])])
    expect(procRates(prev, next, 100, 1).get(10)).toEqual({ cpuPct: 0, ioBps: 0 })
  })
})
