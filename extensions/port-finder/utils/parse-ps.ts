import type { PsRow } from '../types.ts'

/** The `ps` call whose output `parsePs` reads. `comm` is last because it may contain spaces. */
export const PS_ARGS = ['-e', '-o', 'pid=,ppid=,pgid=,sid=,uid=,etimes=,pcpu=,rss=,comm=']

const PS_LINE = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+([\d.]+)\s+(\d+)\s(.*)$/

export function parsePs(stdout: string): PsRow[] {
  const out: PsRow[] = []
  for (const line of stdout.split('\n')) {
    const m = PS_LINE.exec(line)
    if (!m) continue
    out.push({
      pid: Number(m[1]),
      ppid: Number(m[2]),
      pgid: Number(m[3]),
      sid: Number(m[4]),
      uid: Number(m[5]),
      etimes: Number(m[6]),
      pcpu: Number(m[7]),
      rssKb: Number(m[8]),
      name: m[9].trim(),
    })
  }
  return out
}

/** `/proc/<pid>/cmdline` → arguments, or null when empty (kernel threads, zombies). */
export function parseCmdline(raw: string): string[] | null {
  const parts = raw.split('\0')
  if (parts[parts.length - 1] === '') parts.pop()
  return parts.length > 0 && parts.some((p) => p !== '') ? parts : null
}

/** `/etc/passwd` → UID → user name. */
export function parsePasswd(text: string): Map<number, string> {
  const users = new Map<number, string>()
  for (const line of text.split('\n')) {
    if (!line || line.startsWith('#')) continue
    const [name, , uid] = line.split(':')
    if (name && uid !== undefined && /^\d+$/.test(uid)) users.set(Number(uid), name)
  }
  return users
}
