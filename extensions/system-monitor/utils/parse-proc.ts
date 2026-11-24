import type { ProcIo, ProcStat } from '../types.ts'

/**
 * `/proc/<pid>/stat`. `comm` may hold spaces and parentheses, so it spans from the first
 * `(` to the last `)`. Fields after it (1-based as in proc(5)): 3 state, 4 ppid, 5 pgrp,
 * 6 session, 14 utime, 15 stime, 20 num_threads, 22 starttime, 24 rss.
 */
export function parseProcStat(text: string): ProcStat | null {
  const open = text.indexOf('(')
  const close = text.lastIndexOf(')')
  if (open < 0 || close < open) return null
  const pid = Number(text.slice(0, open).trim())
  const rest = text
    .slice(close + 2)
    .trim()
    .split(/\s+/)
  if (!Number.isInteger(pid) || rest.length < 22) return null
  // rest[0] is field 3.
  const f = (n: number) => Number(rest[n - 3]) || 0
  return {
    pid,
    comm: text.slice(open + 1, close),
    state: rest[0],
    ppid: f(4),
    pgid: f(5),
    sid: f(6),
    cpuTicks: f(14) + f(15),
    startTime: f(22),
    rssPages: f(24),
    threads: f(20),
  }
}

/** `/proc/<pid>/status` → name, real UID and resident memory. */
export function parseStatus(text: string): {
  name: string
  uid: number | null
  vmRssKb: number | null
} {
  const name = /^Name:\s*(.*)$/m.exec(text)?.[1] ?? ''
  const uid = /^Uid:\s*(\d+)/m.exec(text)
  const rss = /^VmRSS:\s*(\d+)\s*kB/m.exec(text)
  return { name, uid: uid ? Number(uid[1]) : null, vmRssKb: rss ? Number(rss[1]) : null }
}

/** `/proc/<pid>/io` → bytes read from and written to storage (readable for own processes). */
export function parseIo(text: string | null): ProcIo | null {
  if (!text) return null
  const r = /^read_bytes:\s*(\d+)/m.exec(text)
  const w = /^write_bytes:\s*(\d+)/m.exec(text)
  if (!r || !w) return null
  return { readBytes: Number(r[1]), writeBytes: Number(w[1]) }
}

/** `/proc/<pid>/cmdline` (NUL-separated; empty for kernel threads). */
export function parseCmdline(raw: string): string[] {
  const parts = raw.split('\0')
  if (parts[parts.length - 1] === '') parts.pop()
  return parts
}
