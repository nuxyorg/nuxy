import { parseHumanSize } from './parse-tools.ts'

export interface TreeChild {
  name: string
  path: string
  bytes: number
  mtimeMs: number | null
  isDir: boolean
}

export interface TreeResult {
  total: number
  children: TreeChild[]
}

function joinPath(root: string, name: string): string {
  return root === '/' ? `/${name}` : `${root}/${name}`
}

interface NcduInfo {
  name?: unknown
  dsize?: unknown
  asize?: unknown
  mtime?: unknown
}

type NcduNode = NcduInfo | [NcduInfo, ...NcduNode[]]

function own(info: NcduInfo): number {
  const d = typeof info.dsize === 'number' ? info.dsize : undefined
  const a = typeof info.asize === 'number' ? info.asize : 0
  return d ?? a
}

/** Size and newest mtime of a ncdu node and everything below it. */
function measure(node: NcduNode): { bytes: number; mtime: number | null } {
  if (!Array.isArray(node)) {
    return { bytes: own(node), mtime: typeof node.mtime === 'number' ? node.mtime : null }
  }
  const [info, ...kids] = node
  let bytes = own(info)
  let mtime = typeof info.mtime === 'number' ? info.mtime : null
  for (const k of kids) {
    const m = measure(k)
    bytes += m.bytes
    if (m.mtime !== null && (mtime === null || m.mtime > mtime)) mtime = m.mtime
  }
  return { bytes, mtime }
}

/** gdu `-o-` export (the ncdu JSON format): the root's children with their subtree sizes. */
export function parseGdu(text: string, root: string): TreeResult | null {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return null
  }
  if (!Array.isArray(data) || !Array.isArray(data[3])) return null
  const [info, ...kids] = data[3] as [NcduInfo, ...NcduNode[]]
  if (!info || typeof info !== 'object') return null
  const children: TreeChild[] = []
  let total = own(info)
  for (const k of kids) {
    const head = Array.isArray(k) ? k[0] : k
    const name = typeof head?.name === 'string' ? head.name : null
    if (!name) continue
    const m = measure(k)
    total += m.bytes
    children.push({
      name,
      path: joinPath(root, name),
      bytes: m.bytes,
      mtimeMs: m.mtime === null ? null : m.mtime * 1000,
      isDir: Array.isArray(k),
    })
  }
  return { total, children }
}

interface DustNode {
  size?: unknown
  name?: unknown
  children?: unknown
}

/** `dust -j -o b -d 1 -p`: the root's children. Dust's K/M/G are binary. */
export function parseDust(text: string, root: string): TreeResult | null {
  let data: DustNode
  try {
    data = JSON.parse(text) as DustNode
  } catch {
    return null
  }
  if (!data || typeof data !== 'object' || typeof data.size !== 'string') return null
  const total = parseHumanSize(data.size, true)
  if (total === null) return null
  const kids = Array.isArray(data.children) ? (data.children as DustNode[]) : []
  const children: TreeChild[] = []
  for (const k of kids) {
    if (typeof k?.name !== 'string' || typeof k.size !== 'string') continue
    const bytes = parseHumanSize(k.size, true)
    if (bytes === null) continue
    const name = k.name.slice(k.name.lastIndexOf('/') + 1)
    children.push({
      name,
      path: joinPath(root, name),
      bytes,
      mtimeMs: null,
      isDir: Array.isArray(k.children) && k.children.length > 0,
    })
  }
  return { total, children }
}
