import type { AppRow, ProcRow, View } from '../types.ts'

const MB = 1024 * 1024

export function proc(pid: number, over: Partial<ProcRow> = {}): ProcRow {
  return {
    key: `p:${pid}`,
    pid,
    name: `proc${pid}`,
    user: 'user',
    cpuPct: 1,
    rssBytes: 10 * MB,
    ioBps: 0,
    commandLine: `proc${pid} --flag`,
    stop: `kill -TERM ${pid}`,
    forceStop: `kill -KILL ${pid}`,
    blocked: null,
    category: 'apps',
    ...over,
  }
}

export function app(key: string, pids: number[], over: Partial<AppRow> = {}): AppRow {
  return {
    key,
    kind: 'app',
    name: key.replace(/^\w+:/, ''),
    cpuPct: 10,
    rssBytes: 100 * MB,
    ioBps: 0,
    count: pids.length,
    pids,
    unit: `app-gnome-${key}-1.scope`,
    stop: `systemctl --user stop app-gnome-${key}-1.scope`,
    forceStop: null,
    blocked: null,
    category: 'apps',
    pinned: false,
    expanded: false,
    children: [],
    ...over,
  }
}

/** A view with two apps (Firefox, its two processes; Nuxy, protected). */
export function makeView(over: Partial<View> = {}, expanded: string[] = []): View {
  const firefox = app('app:firefox', [1000, 1001], {
    name: 'Firefox',
    cpuPct: 170,
    expanded: expanded.includes('app:firefox'),
    children: expanded.includes('app:firefox') ? [proc(1001, { cpuPct: 150 }), proc(1000)] : [],
  })
  const nuxy = app('app:nuxy-desktop', [4000], {
    name: 'Nuxy',
    stop: null,
    blocked: 'self',
  })
  return {
    at: 1,
    ready: true,
    verdict: {
      kind: 'cpu',
      level: 'bottleneck',
      source: 'psi',
      pct: 62,
      culprit: {
        key: 'app:firefox',
        name: 'Firefox',
        cpuPct: 170,
        rssBytes: 800 * MB,
        ioBps: 0,
        count: 2,
        growthBytes: 0,
        waiting: 0,
      },
      systemIo: false,
      disk: { name: 'nvme0n1', busyPct: 3 },
      swapInBps: 0,
      availableBytes: 8 * 1024 * MB,
      heat: null,
    },
    meters: {
      cpu: { pct: 25, cores: [50, 0], load: [2.5, 1.3, 1.2], mhz: 3000, maxMhz: 5000 },
      memory: {
        totalBytes: 16 * 1024 * MB,
        usedBytes: 6 * 1024 * MB,
        swapTotalBytes: 0,
        swapUsedBytes: 0,
        swapInBps: 0,
        swapOutBps: 0,
      },
      disks: [{ name: 'nvme0n1', readBps: MB, writeBps: 0, busyPct: 3 }],
      nets: [{ name: 'eno1', rxBps: 1000, txBps: 100 }],
      sensors: [{ chip: 'k10temp', label: 'Tctl', kind: 'cpu', celsius: 50.25, critCelsius: null }],
      gpus: [
        {
          id: 'card0',
          vendor: 'amd',
          name: 'AMD GPU',
          busyPct: 7,
          vramUsedBytes: MB,
          vramTotalBytes: 4 * MB,
          celsius: 46,
        },
      ],
      batteries: [],
    },
    history: {
      cpu: [10, 20, 25],
      memory: [37, 37, 38],
      diskRead: [0, MB, MB],
      diskWrite: [0, 0, 0],
      netRx: [0, 1000, 1000],
      netTx: [0, 100, 100],
      gpu: [5, 6, 7],
      battery: [],
    },
    groupByApp: true,
    sort: 'cpu',
    apps: [{ ...firefox, pinned: true }, nuxy],
    procs: [],
    processCount: 3,
    temperatureUnit: 'c',
    intervalMs: 1000,
    psi: true,
    detailedView: false,
    ...over,
  }
}
