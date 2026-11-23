import type { ContainerInfo, Proto } from '../types.ts'

type PortList = ContainerInfo['ports']

function addRange(out: PortList, from: number, to: number, proto: Proto): void {
  for (let p = from; p <= to && p - from < 1024; p++) {
    if (!out.some((x) => x.port === p && x.proto === proto)) out.push({ port: p, proto })
  }
}

/**
 * Host ports from a `docker ps` Ports column:
 * `0.0.0.0:54322->5432/tcp, [::]:54322->5432/tcp, 0.0.0.0:7000-7002->7000-7002/tcp`.
 * Unpublished ports (`5432/tcp`) are left out.
 */
export function parseDockerPorts(text: string): PortList {
  const out: PortList = []
  for (const part of text.split(',')) {
    const m = /:(\d+)(?:-(\d+))?->[\d-]+\/(tcp|udp)\s*$/.exec(part.trim())
    if (!m) continue
    const from = Number(m[1])
    addRange(out, from, m[2] ? Number(m[2]) : from, m[3] as Proto)
  }
  return out
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '')

/** `docker ps --format '{{json .}}'`: one JSON object per line. */
export function parseDockerPs(stdout: string): ContainerInfo[] {
  const out: ContainerInfo[] = []
  for (const line of stdout.split('\n')) {
    if (!line.trim()) continue
    let o: Record<string, unknown>
    try {
      o = JSON.parse(line) as Record<string, unknown>
    } catch {
      continue
    }
    const id = str(o.ID)
    if (!id) continue
    out.push({
      runtime: 'docker',
      id,
      name: str(o.Names).split(',')[0],
      image: str(o.Image),
      status: str(o.Status),
      ports: parseDockerPorts(str(o.Ports)),
    })
  }
  return out
}

interface PodmanPort {
  host_port?: number
  range?: number
  protocol?: string
}

/** `podman ps --format json`: one JSON array. */
export function parsePodmanPs(stdout: string): ContainerInfo[] {
  let list: unknown
  try {
    list = JSON.parse(stdout)
  } catch {
    return []
  }
  if (!Array.isArray(list)) return []
  const out: ContainerInfo[] = []
  for (const item of list as Array<Record<string, unknown>>) {
    const id = str(item?.Id)
    if (!id) continue
    const ports: PortList = []
    for (const p of (Array.isArray(item.Ports) ? item.Ports : []) as PodmanPort[]) {
      if (!p?.host_port) continue
      const proto: Proto = p.protocol === 'udp' ? 'udp' : 'tcp'
      addRange(ports, p.host_port, p.host_port + Math.max(1, p.range ?? 1) - 1, proto)
    }
    const names = Array.isArray(item.Names) ? (item.Names as unknown[]).map(str) : []
    out.push({
      runtime: 'podman',
      id,
      name: names[0] ?? '',
      image: str(item.Image),
      status: str(item.Status),
      ports,
    })
  }
  return out
}
