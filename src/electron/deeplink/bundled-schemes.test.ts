// cspell:words Abtih Aabc Fexample gweather
import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { parseDeeplinkUrl } from './parse.js'
import { matchDeeplinkScheme } from './manifest.js'

const extensionsDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../extensions'
)

function schemesOf(folder: string): string[] | undefined {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(extensionsDir, folder, 'manifest.json'), 'utf8')
  ) as { deeplinks?: { schemes?: string[] } }
  return manifest.deeplinks?.schemes
}

/**
 * Deeplinks the bundled extensions and the kernel actually produce or document.
 * Dispatch rejects any non-empty path the target manifest does not declare, so
 * each of these must stay covered by `deeplinks.schemes`.
 */
const USED_DEEPLINKS: Array<[folder: string, url: string]> = [
  ['qbittorrent', 'nuxy://qbittorrent/add?url=magnet%3A%3Fxt%3Durn%3Abtih%3Aabc'],
  ['download-manager', 'nuxy://download-manager/add?url=https%3A%2F%2Fexample.com%2Fa.iso'],
  ['settings', 'nuxy://settings/extension/com.nuxy.nyaa'],
  ['reminders', 'nuxy://com.nuxy.reminders/reminder/42'],
  ['ollama', 'nuxy://com.nuxy.ollama/ask?q=hello'],
  ['packages', 'nuxy://com.nuxy.packages/libgweather-4%20python-gobject'],
  ['packages', 'nuxy://com.nuxy.packages/install/libgweather-4'],
  ['packages', 'nuxy://com.nuxy.packages/search?q=gweather'],
  ['packages', 'nuxy://com.nuxy.packages/search/gweather'],
]

describe('bundled deeplinks are declared in their manifests', () => {
  it.each(USED_DEEPLINKS)('%s accepts %s', (folder, url) => {
    const parsed = parseDeeplinkUrl(url)
    expect(parsed).not.toBeNull()
    expect(matchDeeplinkScheme(schemesOf(folder), parsed!.path)).toBe(true)
  })
})
