export interface PingStats {
  sent: number
  received: number
  /** 0…100; 100 when nothing was sent. */
  lossPct: number
  /** Round trip of each reply, ms, in order. */
  rtts: number[]
  min: number | null
  avg: number | null
  max: number | null
  mdev: number | null
  /** `connect: Network is unreachable` and the like: nothing left the machine. */
  unreachable: boolean
  /** The path MTU a router or the kernel reported for an oversized packet. */
  mtuHint: number | null
}

/** iputils `ping` output (stdout and stderr together). */
export function parsePing(text: string): PingStats {
  const rtts = [...text.matchAll(/icmp_seq=\d+ .*?time[=<]([\d.]+) ms/g)].map((m) => Number(m[1]))
  const summary = /(\d+) packets transmitted, (\d+) received/.exec(text)
  const sent = summary ? Number(summary[1]) : 0
  const received = summary ? Number(summary[2]) : 0
  const lossMatch = /([\d.]+)% packet loss/.exec(text)
  const lossPct = lossMatch ? Number(lossMatch[1]) : sent > 0 ? 100 * (1 - received / sent) : 100
  const rtt = /= ([\d.]+)\/([\d.]+)\/([\d.]+)\/([\d.]+) ms/.exec(text)
  const mtu = /mtu ?= ?(\d+)/.exec(text)
  return {
    sent,
    received,
    lossPct,
    rtts,
    min: rtt ? Number(rtt[1]) : null,
    avg: rtt ? Number(rtt[2]) : null,
    max: rtt ? Number(rtt[3]) : null,
    mdev: rtt ? Number(rtt[4]) : null,
    unreachable: /Network is unreachable|No route to host|connect: /i.test(text),
    mtuHint: mtu ? Number(mtu[1]) : null,
  }
}
