import fs from 'fs'
import path from 'path'
import type { IconPackDefinition } from '@nuxyorg/core'

const packs = new Map<string, IconPackDefinition>()
/** Pack name → extension folder of a file-based (v3) pack. */
const packDirs = new Map<string, string>()
/** `${pack}\0${name}` → SVG (null = missing); v3 files are read once. */
const fileCache = new Map<string, string | null>()
let defaultPackName: string | undefined

const ICON_NAME = /^[a-z0-9][a-z0-9-]*$/

/**
 * Registers an icon pack. File-based (v3) packs list names only; pass the
 * extension folder (`dir`) so the main process can read `icons/<name>.svg`.
 */
export function registerIconPack(def: IconPackDefinition, isDefault = false, dir?: string): void {
  packs.set(def.name, def)
  if (dir) packDirs.set(def.name, dir)
  else packDirs.delete(def.name)
  for (const key of [...fileCache.keys()])
    if (key.startsWith(def.name + '\0')) fileCache.delete(key)
  if (isDefault || !defaultPackName) defaultPackName = def.name
}

function fileIcon(pack: IconPackDefinition, names: string[], name: string): string | null {
  const dir = packDirs.get(pack.name)
  if (!dir || !ICON_NAME.test(name) || !names.includes(name)) return null
  const key = `${pack.name}\0${name}`
  if (fileCache.has(key)) return fileCache.get(key)!
  let svg: string | null = null
  try {
    svg = fs.readFileSync(path.join(dir, 'icons', `${name}.svg`), 'utf8')
  } catch {
    svg = null
  }
  fileCache.set(key, svg)
  return svg
}

export function getIcon(name: string, packName?: string): string | null {
  const pack = packName
    ? packs.get(packName)
    : defaultPackName
      ? packs.get(defaultPackName)
      : undefined
  if (!pack) return null
  if (Array.isArray(pack.icons)) return fileIcon(pack, pack.icons, name)
  return (pack.icons as Record<string, string>)[name] ?? null
}

export function getIconPack(packName?: string): IconPackDefinition | null {
  const name = packName ?? defaultPackName
  return (name ? packs.get(name) : undefined) ?? null
}

export function listIconPacks(): string[] {
  return [...packs.keys()]
}

export function getDefaultPackName(): string | undefined {
  return defaultPackName
}

export function clearIconRegistry(): void {
  packs.clear()
  packDirs.clear()
  fileCache.clear()
  defaultPackName = undefined
}
