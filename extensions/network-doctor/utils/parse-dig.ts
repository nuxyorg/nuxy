export interface DigAnswer {
  /** `NOERROR`, `NXDOMAIN`, `SERVFAIL`, …; null when no answer came. */
  status: string | null
  queryMs: number | null
  timedOut: boolean
}

/** `dig +noall +comments +stats` output (stdout and stderr together). */
export function parseDig(text: string): DigAnswer {
  const status = /status: ([A-Z]+)/.exec(text)?.[1] ?? null
  const ms = /Query time: (\d+) msec/.exec(text)?.[1]
  return {
    status,
    queryMs: ms === undefined ? null : Number(ms),
    timedOut: status === null && /timed out|no servers could be reached/.test(text),
  }
}
