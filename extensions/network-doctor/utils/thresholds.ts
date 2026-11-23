import type { Thresholds } from '../../shared/measure.ts'

/** Pass / warn / fail limits of each check (README "Checks" table). */
export const LIMITS = {
  link: {
    /** Wi-Fi signal, %: ≥ pass passes, < fail fails. */
    wifiPassSignal: 60,
    wifiFailSignal: 40,
    /** Networks sharing a 2.4 GHz channel that make it crowded. */
    crowdedNeighbours: 5,
    ethernetPassMbps: 1000,
  },
  gateway: {
    passMsEthernet: 5,
    passMsWifi: 15,
    /** Loss above this fails; any loss up to it warns. */
    failLossPct: 2,
    warnJitterMs: 10,
  },
  dns: {
    passMs: 60,
    warnMs: 150,
    /** System resolver this many times slower than the public one is "slow". */
    slowFactor: 3,
  },
  internet: { passMs: 40, warnMs: 100, failLossPct: 1 },
  https: { passMs: 400, warnMs: 1000 },
  /** ICMP payload sizes; the MTU is the payload + 28 (IP and ICMP headers). */
  mtu: {
    fullPayload: 1472,
    warnPayload: 1400,
    minPayload: 1200,
    /** Probed in parallel: MTU 1500, 1492 (PPPoE), 1480, 1460, 1428, 1420 (WireGuard), 1400 … */
    candidates: [1472, 1464, 1452, 1432, 1400, 1392, 1372, 1252, 1200],
  },
} as const

const lower = (great: number, good: number, average: number, zero: number): Thresholds => ({
  great,
  good,
  average,
  zero,
})

/** Health score scales (`metricScore`: 100 / 75 / 50 / 0), lower is better for all. */
export const SCORE = {
  gatewayLoss: lower(0, 1, 2, 10),
  internetLoss: lower(0, 0.5, 1, 10),
  gatewayMs: { ethernet: lower(5, 10, 20, 100), wifi: lower(15, 30, 60, 300) },
  internetMs: lower(40, 70, 100, 400),
  jitterMs: lower(5, 10, 20, 80),
  dnsMs: lower(60, 100, 150, 1000),
  httpsMs: lower(400, 700, 1000, 5000),
  /** Points taken off the combined score. */
  deduct: { mtuLow: 10, wifiWeak: 15, wifiFair: 5 },
} as const
