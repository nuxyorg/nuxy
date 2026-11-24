// cspell:words paccache
const POWER: Record<string, number> = { '': 0, K: 1, M: 2, G: 3, T: 4, P: 5 }

/**
 * `3.532GB`, `462,0 MB`, `48.2M`, `5.68 GiB`, `0B` → bytes.
 * Units are decimal unless they say `iB` or `binary` is set (journalctl, dust).
 */
export function parseHumanSize(text: string, binary = false): number | null {
  const m = /^\s*(\d+(?:[.,]\d+)?)\s*([kKMGTP]?)(i?)B?\s*$/.exec(text)
  if (!m) return null
  const n = Number(m[1].replace(',', '.'))
  const base = binary || m[3] === 'i' ? 1024 : 1000
  return Math.round(n * base ** POWER[m[2].toUpperCase()])
}

export interface DockerUsage {
  size: number
  reclaimable: number
}

export interface DockerDf {
  images: DockerUsage
  containers: DockerUsage
  volumes: DockerUsage
  buildCache: DockerUsage
}

const DOCKER_TYPES: Record<string, keyof DockerDf> = {
  Images: 'images',
  Containers: 'containers',
  'Local Volumes': 'volumes',
  'Build Cache': 'buildCache',
}

/** `docker system df --format '{{json .}}'` (decimal units, `1.2GB (40%)`). */
export function parseDockerDf(text: string): DockerDf {
  const out: DockerDf = {
    images: { size: 0, reclaimable: 0 },
    containers: { size: 0, reclaimable: 0 },
    volumes: { size: 0, reclaimable: 0 },
    buildCache: { size: 0, reclaimable: 0 },
  }
  for (const line of text.split('\n')) {
    let row: Record<string, unknown>
    try {
      row = JSON.parse(line) as Record<string, unknown>
    } catch {
      continue
    }
    const key = DOCKER_TYPES[String(row.Type)]
    if (!key) continue
    const size = parseHumanSize(String(row.Size ?? ''))
    const reclaimable = parseHumanSize(String(row.Reclaimable ?? '').replace(/\(.*\)/, ''))
    out[key] = { size: size ?? 0, reclaimable: reclaimable ?? 0 }
  }
  return out
}

/** `journalctl --disk-usage`: "… take up 48.2M in the file system." (binary units). */
export function parseJournalUsage(text: string): number | null {
  const m = /take up (\S+) /.exec(text)
  return m ? parseHumanSize(m[1], true) : null
}

/** `paccache -dk1`: "finished dry run: 1079 candidates (disk space saved: 5.68 GiB)". */
export function parsePaccacheDry(text: string): { count: number; bytes: number } | null {
  const m = /dry run: (\d+) candidates? \(disk space saved: ([^)]+)\)/.exec(text)
  if (m) return { count: Number(m[1]), bytes: parseHumanSize(m[2]) ?? 0 }
  if (/no candidate packages/i.test(text)) return { count: 0, bytes: 0 }
  return null
}

/** `flatpak list --columns=ref,size` (tab-separated) → size per ref. */
export function parseFlatpakSizes(text: string): Map<string, number> {
  const out = new Map<string, number>()
  for (const line of text.split('\n')) {
    const [ref, size] = line.split('\t')
    if (!ref || !size) continue
    const bytes = parseHumanSize(size)
    if (bytes !== null) out.set(ref.trim(), bytes)
  }
  return out
}

/** `flatpak list --app --columns=application,runtime` → runtime refs in use. */
export function parseFlatpakAppRuntimes(text: string): Set<string> {
  const out = new Set<string>()
  for (const line of text.split('\n')) {
    const runtime = line.split('\t')[1]?.trim()
    if (runtime) out.add(runtime)
  }
  return out
}
