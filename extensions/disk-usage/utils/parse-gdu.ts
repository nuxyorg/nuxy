import { parseHumanSize } from './parse-tools.ts'

export interface TreeChild {
  name: string
  path: string
  bytes: number
  mtimeMs: number | null
  isDir: boolean
}

export interface FolderSlice {
  total: number
  children: TreeChild[]
}

export interface TreeResult {
  total: number
  children: TreeChild[]
  /** Immediate children of every directory under the scan root (including the root). */
  folders: Map<string, FolderSlice>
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

function walkNcdu(
  node: NcduNode,
  path: string,
  folders: Map<string, FolderSlice>
): { bytes: number; mtime: number | null; isDir: boolean } {
  if (!Array.isArray(node)) {
    return {
      bytes: own(node),
      mtime: typeof node.mtime === 'number' ? node.mtime : null,
      isDir: false,
    }
  }
  const [info, ...kids] = node
  let bytes = own(info)
  let mtime = typeof info.mtime === 'number' ? info.mtime : null
  const children: TreeChild[] = []
  for (const k of kids) {
    const head = Array.isArray(k) ? k[0] : k
    const name = typeof head?.name === 'string' ? head.name : null
    if (!name) continue
    const childPath = joinPath(path, name)
    const m = walkNcdu(k, childPath, folders)
    bytes += m.bytes
    if (m.mtime !== null && (mtime === null || m.mtime > mtime)) mtime = m.mtime
    children.push({
      name,
      path: childPath,
      bytes: m.bytes,
      mtimeMs: m.mtime === null ? null : m.mtime * 1000,
      isDir: m.isDir,
    })
  }
  folders.set(path, { total: bytes, children })
  return { bytes, mtime, isDir: true }
}

/** gdu `-o-` export (the ncdu JSON format): full tree, every folder's children. */
export function parseGdu(text: string, root: string): TreeResult | null {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return null
  }
  if (!Array.isArray(data) || !Array.isArray(data[3])) return null
  const folders = new Map<string, FolderSlice>()
  const walked = walkNcdu(data[3] as NcduNode, root, folders)
  const slice = folders.get(root)
  if (!slice) return null
  return { total: walked.bytes, children: slice.children, folders }
}

interface DustNode {
  size?: unknown
  name?: unknown
  children?: unknown
}

function walkDust(
  node: DustNode,
  path: string,
  folders: Map<string, FolderSlice>
): TreeChild | null {
  if (typeof node?.name !== 'string' || typeof node.size !== 'string') return null
  const bytes = parseHumanSize(node.size, true)
  if (bytes === null) return null
  const name = path === '/' ? path : path.slice(path.lastIndexOf('/') + 1)
  const rawKids = Array.isArray(node.children) ? (node.children as DustNode[]) : []
  const children: TreeChild[] = []
  for (const k of rawKids) {
    if (typeof k?.name !== 'string') continue
    const childPath = k.name.startsWith('/')
      ? k.name
      : joinPath(path, k.name.slice(k.name.lastIndexOf('/') + 1))
    const child = walkDust(k, childPath, folders)
    if (child) children.push(child)
  }
  const isDir = children.length > 0 || rawKids.length > 0
  if (isDir) folders.set(path, { total: bytes, children })
  return { name, path, bytes, mtimeMs: null, isDir }
}

/** `dust -j -o b -d N -p`: nested children when depth > 1. */
export function parseDust(text: string, root: string): TreeResult | null {
  let data: DustNode
  try {
    data = JSON.parse(text) as DustNode
  } catch {
    return null
  }
  if (!data || typeof data !== 'object' || typeof data.size !== 'string') return null
  const folders = new Map<string, FolderSlice>()
  const top = walkDust({ ...data, name: root }, root, folders)
  if (!top) return null
  const slice = folders.get(root) ?? { total: top.bytes, children: [] }
  // Leaf-only root (no children array): still a valid result.
  if (!folders.has(root)) folders.set(root, slice)
  return { total: top.bytes, children: slice.children, folders }
}
